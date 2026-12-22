"""One rent: the limits, the offers, the host row, then the create at the supplier.

The host row goes in before the create, under the lock of the limit check, so two rents never both
take the last place. A limit that refuses one offer lets the rent go on with the next one.
"""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass, field
from datetime import timedelta
from typing import TYPE_CHECKING

from launchwright.kernel import LaunchwrightError
from launchwright.queue import uuid7

from ...broker.services.tokens import mint
from ...budget.services.limits import Candidate, LimitRefusal, refuse
from ...placement.services.plan import Pool
from ...placement.services.quarantine import quarantined
from ...placement.services.rent_blocks import rent_block
from ...placement.services.suppress import CREATE_FAILED, NEUTRAL_CODES, UNCERTAIN
from ...services.errors import CAPACITY, NO_OFFER, REFUSED, limit_error
from ...services.store import HostRecord, unknown_host
from ..drivers.gpu_provider.contract import EnvPolicy, GpuProvider, Machine
from ..drivers.host_join.contract import JoinKey
from .env import JOIN_KEY, JOIN_SERVER, apply_env_policy
from .images import pool_image
from .offers import Held, PoolOffer, PoolOffers

if TYPE_CHECKING:
    from .fleet import Fleet

log = logging.getLogger("launchwright.gpu.fleet")

#: The statuses of a refused create that made no machine and that another supplier can serve.
_CERTAIN_REFUSALS = (400, 404)


def _certain_refusal(error: LaunchwrightError) -> int | None:
    """The status of a refused create that ends its supplier for this rent, else None."""
    if error.code != REFUSED or error.context.get("uncertain"):
        return None
    status = error.context.get("status")
    return status if status in _CERTAIN_REFUSALS else None


@dataclass
class _Attempt:
    """What one rent tried. ``tried`` names each offer that gave no host."""

    pool: Pool
    tried: list[str] = field(default_factory=list)
    images: dict[EnvPolicy, str] = field(default_factory=dict)
    closed: set[str] = field(default_factory=set)
    limit: LimitRefusal | None = None
    refused: LaunchwrightError | None = None

    def refuse_offer(self, found: PoolOffer, refusal: LimitRefusal) -> None:
        self.limit = self.limit or refusal
        self.tried.append(f"{found.name} {refusal.level} {refusal.name} at its limit")

    def refuse_supplier(self, found: PoolOffer, status: int, error: LaunchwrightError) -> None:
        """A refusal for the request itself repeats on each offer of the supplier."""
        self.refused = error
        self.closed.add(found.supplier)
        self.tried.append(f"{found.name} refused {status}")
        log.warning(
            "supplier refused the create; the rent asks the next supplier",
            extra={
                "pool": self.pool.name,
                "provider": found.supplier,
                "status": status,
                "excerpt": error.context.get("excerpt", ""),
            },
        )

    def error(self) -> LaunchwrightError:
        """The error of a rent that no supplier served: the limit, else the last refusal, else no
        capacity."""
        pool = self.pool
        context = {"pool": pool.name, "shape": pool.shape, "tried": self.tried}
        if self.limit is not None:
            found = limit_error(self.limit)
        elif self.refused is not None:
            found = self.refused
        else:
            return LaunchwrightError(
                "gpu.fleet.no_capacity",
                f"no supplier of shape {pool.shape} rented a host for pool {pool.name}",
                context=context,
            )
        return LaunchwrightError(found.code, found.message, context={**found.context, **context})


class HostRenter:
    """Rents one host at a time for ``fleet``, with the values that the fleet holds."""

    def __init__(self, fleet: Fleet) -> None:
        self.fleet = fleet

    async def rent(self, pool: Pool, purpose: str | None = None) -> HostRecord:
        fleet = self.fleet
        suppliers = fleet.pool_suppliers(pool)
        if fleet.budget is not None and not set(suppliers) & set(fleet.owned):
            await fleet.budget.guard()
        limits = fleet.resolved.limits
        usage = await fleet.usage()
        block = rent_block(fleet.plan, pool, limits, usage, suppliers, fleet.owned)
        if block is not None:
            raise block.error()
        attempt = _Attempt(pool)
        held = await self._held()
        offers = PoolOffers(fleet.manager, fleet.plan, pool, suppliers, held, attempt.tried)
        try:
            async for found in offers.in_order():
                if found.supplier in attempt.closed:
                    continue
                refusal = refuse(limits, usage, self._candidate(pool, found))
                if refusal is not None:
                    attempt.refuse_offer(found, refusal)
                    continue
                host = await self._take(attempt, found, purpose)
                if host is not None:
                    return host
        finally:
            offers.warn_skipped()
        raise attempt.error() from attempt.refused

    def _candidate(self, pool: Pool, found: PoolOffer) -> Candidate:
        return Candidate(
            group=pool.group,
            card=found.card,
            supplier=found.supplier,
            gpus=found.shape.gpus,
            price_minor=found.offer.price_minor,
            currency=found.offer.currency,
            owned=found.supplier in self.fleet.owned,
        )

    async def _held(self) -> Held:
        """The machines in quarantine now, by ``(supplier, machine)``."""
        rules = self.fleet.quarantine
        if not rules.steps:
            return {}
        now = self.fleet.clock()
        since = now - timedelta(seconds=rules.window_seconds)
        return quarantined(await self.fleet.store.strikes(since), now, rules)

    async def _take(
        self, attempt: _Attempt, found: PoolOffer, purpose: str | None
    ) -> HostRecord | None:
        """The host of one offer, or None when the rent goes on with the next offer."""
        fleet, pool = self.fleet, attempt.pool
        provider = fleet.manager.driver(found.supplier)
        policy = provider.env_policy()
        if policy not in attempt.images:
            variant = pool.variant(policy)
            attempt.images[policy] = await pool_image(variant, found.shape, fleet.images)
        try:
            made = await self._create(provider, pool, found, attempt.images[policy], purpose)
        except LaunchwrightError as error:
            if error.code in (CAPACITY, NO_OFFER):
                attempt.tried.append(found.name)
                return None
            status = _certain_refusal(error)
            if status is None:
                raise
            attempt.refuse_supplier(found, status, error)
            return None
        if isinstance(made, LimitRefusal):
            attempt.refuse_offer(found, made)
            return None
        return made

    async def _create(
        self, provider: GpuProvider, pool: Pool, found: PoolOffer, image: str, purpose: str | None
    ) -> HostRecord | LimitRefusal:
        fleet = self.fleet
        host_id = uuid7()
        token = mint(host_id)
        policy = provider.env_policy()
        label = f"{fleet.settings.own_prefix}{pool.name}-{host_id[-12:]}"
        env = fleet.host_env(pool, host_id, token.token)
        key = await fleet.join_key(label)
        if key is not None:
            env = {**env, JOIN_KEY: key.key, JOIN_SERVER: key.server}
        host_env = apply_env_policy(env, policy)
        if host_env.stripped:
            log.info(
                "host env stripped for an untrusted provider",
                extra={"provider": found.supplier, "keys": list(host_env.stripped)},
            )
        host = HostRecord(
            id=host_id,
            label=label,
            pool=pool.name,
            shape=found.shape.name,
            provider=found.supplier,
            trust=policy,
            price_minor=found.offer.price_minor,
            currency=found.offer.currency,
            token_digest=token.digest,
            services=pool.services,
            created_at=fleet.clock(),
            provider_machine=found.offer.machine,
            provider_owner=found.offer.owner,
            group=pool.group,
            card=found.card,
            gpus=found.shape.gpus,
            purpose=purpose,
        )
        candidate = self._candidate(pool, found)
        limits = fleet.resolved.limits
        refusal = await fleet.store.add_host_checked(
            host, lambda rows: refuse(limits, fleet.measure(rows), candidate)
        )
        if refusal is not None:
            await fleet.discard_key(key, label)
            return refusal
        machine = await self._machine(provider, found, image, host_env.env, host, key)
        return await self._started(provider, host, machine)

    async def _machine(
        self,
        provider: GpuProvider,
        found: PoolOffer,
        image: str,
        env: dict[str, str],
        host: HostRecord,
        key: JoinKey | None,
    ) -> Machine:
        """Create the machine. A failed create ends the host row. The row of an uncertain one
        stays live, so it counts under the limits until the reaper settles it."""
        fleet = self.fleet
        try:
            return await asyncio.to_thread(
                provider.create,
                found.shape,
                image,
                env,
                fleet.settings.public_key,
                label=host.label,
                offer=found.offer,
            )
        except LaunchwrightError as error:
            uncertain = bool(error.context.get("uncertain"))
            reason = f"{CREATE_FAILED}{error.code}{UNCERTAIN if uncertain else ''}"
            if uncertain and error.code not in NEUTRAL_CODES:
                await fleet.store.update_host(host.id, release_reason=reason)
            else:
                await fleet.store.update_host(
                    host.id, state="dead", released_at=fleet.clock(), release_reason=reason
                )
            if not uncertain:
                await fleet.discard_key(key, host.label)
            raise

    async def _started(
        self, provider: GpuProvider, host: HostRecord, machine: Machine
    ) -> HostRecord:
        price = host.price_minor if machine.price_minor is None else machine.price_minor
        store = self.fleet.store
        started = await store.update_host_if(
            host.id, "requested", machine_id=machine.id, state="starting", price_minor=price
        )
        if started is not None:
            return started
        # The host was released while the provider created it: destroy the new machine now, so a
        # released host never comes back as a running machine.
        await asyncio.to_thread(provider.destroy, machine.id)
        await self.fleet.revoke(provider, host.label)
        current = await store.get_host(host.id)
        if current is None:
            raise unknown_host(host.id)
        return current
