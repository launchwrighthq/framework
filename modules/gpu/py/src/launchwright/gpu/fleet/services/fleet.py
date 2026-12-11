"""The fleet: rent and release hosts through the providers, with the env policy and the budget.

``rent`` tries the suppliers of the pool (``Pool.suppliers``, else those of the shape). With
``Shape.order = "listed"`` it takes them in order, and the offers of each supplier cheapest
first. With ``"price"`` it asks every supplier and takes the offers cheapest first across them
(``rank_offers``). A capacity refusal moves to the next offer. Each supplier rents the image of
its trust level (``Pool.variant``). Before each ``create``, the fleet mints a broker token, asks
the host join for a key (a failed call ends the rent), builds the host env and applies the env
policy of the provider. An untrusted host gets the broker keys and the join keys only.

Ownership. A host label is ``<labelPrefix><environment>-<pool>-<id>`` (``own_prefix``), and the
fleet lists, reaps and destroys only machines under its own prefix. Before it destroys the
machine of a host, it reads the label of that machine again: a machine with another label is
never destroyed (``gpu.fleet.label_mismatch``). A machine with an own label and no live host is
an orphan; ``reap`` destroys it after ``orphanGraceSeconds``. An own label is
``<own prefix><pool of the plan>-<12 hex>`` (``owns``), so environment ``dev`` never takes a label
of environment ``dev-laptop``. ``down`` and ``status`` also take only the hosts with an own label.
Without ``environment``, ``reap`` touches only machines whose label is in the host records of
this fleet. Inside a pass
(``begin_pass``) the fleet destroys at most ``maxDestroys`` machines; the next one raises
``gpu.fleet.destroy_cap``.
"""

from __future__ import annotations

import asyncio
import logging
import re
from collections.abc import AsyncIterator, Callable, Mapping
from dataclasses import dataclass, replace
from datetime import datetime, timedelta

from launchwright.gpu_image import Registry
from launchwright.kernel import LaunchwrightError
from launchwright.queue import uuid7

from ...broker.services.tokens import mint
from ...budget.services.budget import Budget
from ...cost.services.cost import CostMeter, now_utc
from ...placement.services.plan import FleetPlan, Pool
from ...placement.services.quarantine import (
    Quarantine,
    QuarantineRules,
    quarantined,
    strike_reason,
)
from ...placement.services.suppress import CREATE_FAILED, PROVIDER_DEAD
from ...services.errors import CAPACITY, NO_OFFER, REFUSED
from ...services.store import FleetStore, HostRecord, StrikeRecord
from ...settings import FleetSettings
from ..drivers.gpu_provider.contract import (
    PULL_CREDENTIAL,
    CredentialedProvider,
    EnvPolicy,
    GpuProvider,
    Offer,
    Quote,
    Shape,
)
from ..drivers.host_join.contract import HostJoin, JoinKey
from .env import BROKER_TOKEN, BROKER_URL, HOST_ID, JOIN_KEY, JOIN_SERVER, apply_env_policy
from .images import pool_image
from .manager import GpuFleetManager

log = logging.getLogger("launchwright.gpu.fleet")

#: The end of a ``tried`` entry for an offer on a machine in quarantine.
_QUARANTINED = " quarantined"
#: The statuses of a refused create that made no machine and that another supplier can serve.
_CERTAIN_REFUSALS = (400, 404)
#: The end of a host label: the last 12 hex digits of the host id.
_LABEL_TAIL = re.compile(r"^[0-9a-f]{12}$")


def rank_offers(found: list[tuple[str, Offer]], shape: Shape) -> list[tuple[str, Offer]]:
    """The ``(supplier, offer)`` pairs cheapest first. An offer in another currency than the
    shape comes after every offer in the shape currency. A tie keeps the order of ``found``."""
    return sorted(found, key=lambda pair: (pair[1].currency != shape.currency, pair[1].price_minor))


@dataclass(frozen=True)
class ShapeQuote:
    shape: str
    provider: str
    quote: Quote | None
    error: str | None = None


def _rentable(
    supplier: str,
    offers: list[Offer],
    held: Mapping[tuple[str, str], Quarantine],
    tried: list[str],
) -> list[Offer]:
    """The offers on no machine in quarantine. Each other offer goes in ``tried``. An offer that
    names no machine always stays."""
    kept: list[Offer] = []
    for offer in offers:
        if offer.machine is not None and (supplier, offer.machine) in held:
            tried.append(f"{supplier}:{offer.offer_id}{_QUARANTINED}")
        else:
            kept.append(offer)
    return kept


def _certain_refusal(error: LaunchwrightError) -> int | None:
    """The status of a refused create that ends its supplier for this rent, else None."""
    if error.code != REFUSED or error.context.get("uncertain"):
        return None
    status = error.context.get("status")
    return status if status in _CERTAIN_REFUSALS else None


def _warn_refused(pool: Pool, supplier: str, status: int, error: LaunchwrightError) -> None:
    log.warning(
        "supplier refused the create; the rent asks the next supplier",
        extra={
            "pool": pool.name,
            "provider": supplier,
            "status": status,
            "excerpt": error.context.get("excerpt", ""),
        },
    )


def _rent_error(
    pool: Pool, shape: Shape, tried: list[str], refused: LaunchwrightError | None
) -> LaunchwrightError:
    """The error of a rent that no supplier served: the last refusal, else no capacity."""
    context = {"pool": pool.name, "shape": shape.name, "tried": tried}
    if refused is None:
        return LaunchwrightError(
            "gpu.fleet.no_capacity",
            f"no supplier of shape {shape.name} rented a host for pool {pool.name}",
            context=context,
        )
    return LaunchwrightError(refused.code, refused.message, context={**refused.context, **context})


class Fleet:
    """Rent, release and list hosts. Every provider call runs in a worker thread."""

    def __init__(
        self,
        manager: GpuFleetManager,
        store: FleetStore,
        plan: FleetPlan,
        settings: FleetSettings,
        *,
        meter: CostMeter | None = None,
        budget: Budget | None = None,
        clock: Callable[[], datetime] = now_utc,
        images: Registry | None = None,
        quarantine: QuarantineRules | None = None,
        join: HostJoin | None = None,
    ) -> None:
        self.manager = manager
        self.store = store
        self.plan = plan
        self.settings = settings
        self.meter = meter or CostMeter(store, clock)
        self.budget = budget
        self.clock = clock
        #: Resolves the image digest of a pool with a ``gpu-image`` base (``images.py``).
        self.images = images
        #: A rent skips each offer on a machine that these rules hold in quarantine.
        self.quarantine = quarantine or QuarantineRules()
        #: Gives each host its join key. None: a host joins nothing.
        self.join = join
        #: The first time ``reap`` saw each orphan label.
        self.first_seen: dict[str, datetime] = {}
        self._destroys: int | None = None

    def begin_pass(self) -> None:
        """Start a pass: from now on at most ``maxDestroys`` destroys until ``end_pass``."""
        self._destroys = 0

    def end_pass(self) -> None:
        self._destroys = None

    def _count_destroy(self, label: str) -> None:
        if self._destroys is None:
            return
        if self._destroys >= self.settings.max_destroys:
            raise LaunchwrightError(
                "gpu.fleet.destroy_cap",
                f"this pass destroyed {self._destroys} machines, the cap; {label} waits",
                context={"label": label, "cap": self.settings.max_destroys},
            )
        self._destroys += 1

    async def _destroy(self, provider: GpuProvider, machine_id: str, label: str) -> None:
        """Destroy one machine, then remove its node and hand back its pull credential."""
        self._count_destroy(label)
        await asyncio.to_thread(provider.destroy, machine_id)
        await self._revoke(provider, label)

    async def _revoke(self, provider: GpuProvider, label: str) -> None:
        await self._leave(label)
        if provider.supports(PULL_CREDENTIAL) and isinstance(provider, CredentialedProvider):
            await asyncio.to_thread(provider.revoke_credential, label)

    async def _leave(self, label: str) -> None:
        """Remove the node of a destroyed host. The machine is gone, so a failure cannot stop
        the release: it logs an error, and the operator removes the node by hand."""
        if self.join is None:
            return
        try:
            await asyncio.to_thread(self.join.remove, label)
        except LaunchwrightError as error:
            log.error(
                "the node of a destroyed host stays in the network; remove it by hand",
                extra={"label": label, "code": error.code, "reason": error.message},
            )

    async def _discard(self, key: JoinKey | None, label: str) -> None:
        """Delete the key of a create that made no machine. A failure logs a warning: the key
        expires after ``keyTtlSeconds`` anyway."""
        if key is None or self.join is None:
            return
        try:
            await asyncio.to_thread(self.join.discard, key)
        except LaunchwrightError as error:
            log.warning(
                "the unused join key was not deleted; it expires by itself",
                extra={"label": label, "code": error.code, "reason": error.message},
            )

    def owns(self, label: str) -> bool:
        """True for ``<own prefix><pool>-<12 hex>`` with a pool of the plan."""
        own_prefix = self.settings.own_prefix
        if not label.startswith(own_prefix):
            return False
        pool, _, tail = label.removeprefix(own_prefix).rpartition("-")
        return pool in self.plan.pools and bool(_LABEL_TAIL.match(tail))

    def suppliers(self, shape: Shape, pool: Pool | None = None) -> list[str]:
        """The suppliers of ``pool`` when it names some, else those of ``shape``."""
        if pool is not None and pool.suppliers:
            return list(pool.suppliers)
        return list(shape.suppliers) or [self.settings.default]

    def supplier_names(self) -> list[str]:
        """Every supplier of a shape or a pool of the plan, sorted."""
        names = {s for shape in self.plan.shapes.values() for s in self.suppliers(shape)}
        names.update(s for pool in self.plan.pools.values() for s in pool.suppliers)
        return sorted(names)

    def host_env(self, pool: Pool, host_id: str, token: str) -> dict[str, str]:
        """The full env of a host, before the env policy."""
        if not self.settings.broker_url:
            raise LaunchwrightError(
                "gpu.fleet.broker_url",
                "gpu.fleet.brokerUrl is not set; a host cannot reach the broker",
                context={"key": "gpu.fleet.brokerUrl"},
            )
        own = {k: v for k, v in pool.env.items() if k not in (JOIN_KEY, JOIN_SERVER)}
        return {
            **own,
            BROKER_URL: self.settings.broker_url,
            BROKER_TOKEN: token,
            HOST_ID: host_id,
        }

    async def _join_key(self, label: str) -> JoinKey | None:
        """A new join key for the host ``label``, or None."""
        if self.join is None:
            return None
        return await asyncio.to_thread(self.join.key, label)

    async def rent(self, pool_name: str, *, count: int = 1) -> list[HostRecord]:
        """Rent ``count`` hosts for a pool. Raise ``gpu.budget.over`` at the daily cap."""
        pool = self.plan.pool(pool_name)
        return [await self._rent_one(pool) for _ in range(count)]

    async def _rent_one(self, pool: Pool) -> HostRecord:
        if self.budget is not None:
            await self.budget.guard()
        shape = self.plan.shape_of(pool)
        images: dict[EnvPolicy, str] = {}
        tried: list[str] = []
        refused: LaunchwrightError | None = None
        closed: set[str] = set()
        try:
            async for supplier, offer in self._offers(pool, shape, tried):
                if supplier in closed:
                    continue
                provider = self.manager.driver(supplier)
                policy = provider.env_policy()
                if policy not in images:
                    images[policy] = await pool_image(pool.variant(policy), shape, self.images)
                try:
                    return await self._create(
                        supplier, provider, pool, shape, images[policy], offer
                    )
                except LaunchwrightError as error:
                    if error.code in (CAPACITY, NO_OFFER):
                        tried.append(f"{supplier}:{offer.offer_id}")
                        continue
                    status = _certain_refusal(error)
                    if status is None:
                        raise
                    # A refusal for the request itself repeats on each offer of the supplier.
                    refused = error
                    closed.add(supplier)
                    tried.append(f"{supplier}:{offer.offer_id} refused {status}")
                    _warn_refused(pool, supplier, status, error)
        finally:
            self._warn_skipped(pool, tried)
        raise _rent_error(pool, shape, tried, refused) from refused

    async def _offers(
        self, pool: Pool, shape: Shape, tried: list[str]
    ) -> AsyncIterator[tuple[str, Offer]]:
        """The ``(supplier, offer)`` pairs in rent order. ``listed`` asks each supplier only when
        the one before gave no host. ``price`` asks all of them first, and skips a supplier whose
        ``offers`` call fails; its error code goes in ``tried``. An offer on a machine in
        quarantine is never given; it goes in ``tried``."""
        names = self.suppliers(shape, pool)
        held = await self._quarantined()
        if shape.order == "listed":
            for supplier in names:
                provider = self.manager.driver(supplier)
                offers = await asyncio.to_thread(provider.offers, shape)
                if not offers:
                    tried.append(f"{supplier}:no offer")
                for offer in _rentable(supplier, offers, held, tried):
                    yield supplier, offer
            return
        found: list[tuple[str, Offer]] = []
        for supplier in names:
            try:
                offers = await asyncio.to_thread(self.manager.driver(supplier).offers, shape)
            except LaunchwrightError as error:
                log.warning(
                    "supplier offers failed; price order skips it",
                    extra={"provider": supplier, "code": error.code},
                )
                tried.append(f"{supplier}:{error.code}")
                continue
            if not offers:
                tried.append(f"{supplier}:no offer")
            found.extend((supplier, o) for o in _rentable(supplier, offers, held, tried))
        for pair in rank_offers(found, shape):
            yield pair

    async def _quarantined(self) -> Mapping[tuple[str, str], Quarantine]:
        """The machines in quarantine now, by ``(supplier, machine)``."""
        rules = self.quarantine
        if not rules.steps:
            return {}
        now = self.clock()
        strikes = await self.store.strikes(now - timedelta(seconds=rules.window_seconds))
        return quarantined(strikes, now, rules)

    def _warn_skipped(self, pool: Pool, tried: list[str]) -> None:
        skipped = sum(1 for entry in tried if entry.endswith(_QUARANTINED))
        if skipped:
            log.warning(
                "rent skipped offers on machines in quarantine",
                extra={"pool": pool.name, "skipped": skipped},
            )

    async def _strike(self, host: HostRecord) -> None:
        """Give the machine of an ended host its strike, when the end is a fault of the machine.
        ``host`` carries its release reason and time. The strike goes in before the host row
        ends, so a failed write leaves the host live and the next pass writes it again. The host
        id is the key of the strike, so a second write for the same host changes nothing."""
        reason = strike_reason(host)
        if reason is None or not host.provider_machine:
            return
        strike = StrikeRecord(
            id=host.id,
            provider=host.provider,
            machine=host.provider_machine,
            owner=host.provider_owner,
            reason=reason,
            at=host.released_at or self.clock(),
        )
        try:
            await self.store.add_strike(strike)
        except Exception as error:
            raise LaunchwrightError(
                "gpu.fleet.strike_failed",
                f"the strike of host {host.id} for machine "
                f"{host.provider}:{host.provider_machine} was not written, and the host stays "
                f"live until the next pass: {error}",
                context={
                    "host": host.id,
                    "provider": host.provider,
                    "machine": host.provider_machine,
                },
            ) from error

    async def _create(
        self,
        supplier: str,
        provider: GpuProvider,
        pool: Pool,
        shape: Shape,
        image: str,
        offer: Offer,
    ) -> HostRecord:
        host_id = uuid7()
        token = mint(host_id)
        policy = provider.env_policy()
        label = f"{self.settings.own_prefix}{pool.name}-{host_id[-12:]}"
        env = self.host_env(pool, host_id, token.token)
        key = await self._join_key(label)
        if key is not None:
            env = {**env, JOIN_KEY: key.key, JOIN_SERVER: key.server}
        host_env = apply_env_policy(env, policy)
        if host_env.stripped:
            log.info(
                "host env stripped for an untrusted provider",
                extra={"provider": supplier, "keys": list(host_env.stripped)},
            )
        host = HostRecord(
            id=host_id,
            label=label,
            pool=pool.name,
            shape=shape.name,
            provider=supplier,
            trust=policy,
            price_minor=offer.price_minor,
            currency=offer.currency,
            token_digest=token.digest,
            services=pool.services,
            created_at=self.clock(),
            provider_machine=offer.machine,
            provider_owner=offer.owner,
        )
        await self.store.add_host(host)
        try:
            machine = await asyncio.to_thread(
                provider.create,
                shape,
                image,
                host_env.env,
                self.settings.public_key,
                label=label,
                offer=offer,
            )
        except LaunchwrightError as error:
            uncertain = bool(error.context.get("uncertain"))
            # An uncertain create may have made a machine: the reaper finds it by its label.
            await self.store.update_host(
                host_id,
                state="dead",
                released_at=self.clock(),
                release_reason=f"{CREATE_FAILED}{error.code}"
                + (" (uncertain)" if uncertain else ""),
            )
            if not uncertain:
                await self._discard(key, label)
            raise
        started = await self.store.update_host_if(
            host_id,
            "requested",
            machine_id=machine.id,
            state="starting",
            price_minor=machine.price_minor
            if machine.price_minor is not None
            else offer.price_minor,
        )
        if started is None:
            # The host was released while the provider created it: destroy the new machine now,
            # so a released host never comes back as a running machine.
            await asyncio.to_thread(provider.destroy, machine.id)
            await self._revoke(provider, label)
            current = await self.store.get_host(host_id)
            if current is None:
                raise LaunchwrightError(
                    "gpu.host.unknown", f"no host {host_id}", context={"host": host_id}
                )
            return current
        return started

    async def release(self, host_id: str, reason: str = "released") -> HostRecord:
        """Destroy the machine of a host, mark the host released and write its cost row."""
        host = await self.store.get_host(host_id)
        if host is None:
            raise LaunchwrightError(
                "gpu.host.unknown", f"no host {host_id}", context={"host": host_id}
            )
        if not host.live:
            return host
        if host.machine_id:
            provider = self.manager.driver(host.provider)
            current = await asyncio.to_thread(provider.status, host.machine_id)
            if current is not None and current.label != host.label:
                await self.store.update_host(
                    host_id, state="dead", released_at=self.clock(), release_reason="label mismatch"
                )
                raise LaunchwrightError(
                    "gpu.fleet.label_mismatch",
                    f"machine {host.machine_id} has another label than host {host.label}; "
                    "it is not destroyed",
                    context={"host": host_id, "machine": host.machine_id, "label": current.label},
                )
            await self._destroy(provider, host.machine_id, host.label)
        at = self.clock()
        # A beat can set the ready time while the destroy runs: the strike reads the row again.
        current_row = await self._host(host_id)
        await self._strike(replace(current_row, released_at=at, release_reason=reason))
        released = await self.store.update_host(
            host_id, state="released", released_at=at, release_reason=reason
        )
        await self.meter.record_machine(released)
        return released

    async def drain(self, host_id: str) -> HostRecord:
        """Mark a host to drain. Its next beat tells the agent to finish its calls."""
        host = await self._host(host_id)
        if not host.live or host.drain:
            return host
        return await self.store.update_host(host_id, drain=True)

    async def own_hosts(self) -> list[HostRecord]:
        """The live hosts with an own label (``owns``). The hosts of another environment in the
        same database stay out."""
        return [h for h in await self.store.hosts() if self.owns(h.label)]

    async def down(self, reason: str = "fleet down") -> list[HostRecord]:
        """Release every live host of this fleet and environment."""
        return [await self.release(h.id, reason) for h in await self.own_hosts()]

    async def status(self) -> list[HostRecord]:
        return await self.own_hosts()

    async def quotes(self, shape_names: list[str] | None = None) -> list[ShapeQuote]:
        """The quote of each supplier of each shape. A provider error becomes a row."""
        rows: list[ShapeQuote] = []
        for name, shape in self.plan.shapes.items():
            if shape_names and name not in shape_names:
                continue
            for supplier in self.suppliers(shape):
                try:
                    quote = await asyncio.to_thread(self.manager.driver(supplier).quote, shape)
                    rows.append(ShapeQuote(name, supplier, quote))
                except LaunchwrightError as error:
                    rows.append(ShapeQuote(name, supplier, None, error.code))
        return rows

    async def reap(self) -> list[str]:
        """Destroy the dead machines and the orphans of this fleet and environment. Return the
        destroyed machine ids. An orphan waits ``orphanGraceSeconds`` from its first sighting.
        At most ``maxDestroys`` machines go per call; the rest wait for the next call."""
        own = self.begin_pass_if_none()
        try:
            return await self._reap()
        finally:
            if own:
                self.end_pass()

    def begin_pass_if_none(self) -> bool:
        if self._destroys is not None:
            return False
        self.begin_pass()
        return True

    async def _reap(self) -> list[str]:
        now = self.clock()
        reaped: list[str] = []
        own_prefix = self.settings.own_prefix
        live = {h.label for h in await self.store.hosts()}
        # Without an environment, the bare prefix also matches the machines of every other
        # environment on the account, so only a label in the host records of this fleet counts.
        recorded = (
            None
            if self.settings.environment
            else {h.label for h in await self.store.hosts(live=False)}
        )
        seen: set[str] = set()
        for name in self.supplier_names():
            provider = self.manager.driver(name)
            for machine in await asyncio.to_thread(provider.list, own_prefix):
                if not self.owns(machine.label):
                    continue
                if recorded is not None and machine.label not in recorded:
                    continue
                dead = machine.state == "dead"
                if not dead and machine.label in live:
                    continue
                if not dead:
                    seen.add(machine.label)
                    first = self.first_seen.setdefault(machine.label, now)
                    if (now - first).total_seconds() < self.settings.orphan_grace_seconds:
                        continue
                try:
                    await self._destroy(provider, machine.id, machine.label)
                except LaunchwrightError as error:
                    if error.code != "gpu.fleet.destroy_cap":
                        raise
                    log.warning("reap stopped at the destroy cap", extra={"label": machine.label})
                    return await self._settle(reaped)
                self.first_seen.pop(machine.label, None)
                reaped.append(machine.id)
        for label in set(self.first_seen) - seen:
            del self.first_seen[label]
        return await self._settle(reaped)

    async def _settle(self, reaped: list[str]) -> list[str]:
        """Mark the hosts of the reaped machines dead and write their cost rows."""
        by_machine: Mapping[str, HostRecord] = {
            h.machine_id: h for h in await self.store.hosts() if h.machine_id
        }
        for machine_id in reaped:
            host = by_machine.get(machine_id)
            if host is not None:
                at = self.clock()
                await self._strike(replace(host, released_at=at, release_reason=PROVIDER_DEAD))
                ended = await self.store.update_host(
                    host.id, state="dead", released_at=at, release_reason=PROVIDER_DEAD
                )
                await self.meter.record_machine(ended)
        return reaped

    async def _host(self, host_id: str) -> HostRecord:
        host = await self.store.get_host(host_id)
        if host is None:
            raise LaunchwrightError(
                "gpu.host.unknown", f"no host {host_id}", context={"host": host_id}
            )
        return host
