"""The fleet: rent and release hosts through the providers, with the env policy and the budget.

``rent`` tries the suppliers of the pool (``Pool.suppliers``, else those of the shape). With
``Shape.order = "listed"`` it takes them in order, and the offers of each supplier cheapest
first. With ``"price"`` it takes the offers cheapest first across all of them (``offers.py``).
``rent.py`` checks the limits, writes the host row and calls the supplier. Each supplier rents the
image of its trust level (``Pool.variant``). An untrusted host gets the broker keys and the join
keys only.

``plan`` gives the plan in force: the plan of the file under the live settings. A plan that a
caller sets is a plan of the file. ``refresh`` reads the live settings again.

Ownership. A host label is ``<labelPrefix><environment>-<pool>-<id>`` (``own_prefix``), and the
fleet lists, reaps and destroys only machines under its own prefix. Before it destroys the
machine of a host, it reads the label of that machine again: a machine with another label is
never destroyed (``gpu.fleet.label_mismatch``). A machine with an own label and no live host is
an orphan; ``reap`` (``reap.py``) destroys it after ``orphanGraceSeconds``. An own label is
``<own prefix><pool of the plan>-<12 hex>`` (``owns``), so environment ``dev`` never takes a label
of environment ``dev-laptop``. ``down`` and ``status`` take only the own rows (``own_rows.py``).
Without ``environment``, ``reap`` touches only machines whose label is in the host records of
this fleet. Inside a pass (``begin_pass``) the fleet destroys at most ``maxDestroys`` machines;
the next one raises ``gpu.fleet.destroy_cap``.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Callable, Iterable
from dataclasses import dataclass, replace
from datetime import datetime

from launchwright.gpu_image import Registry
from launchwright.kernel import LaunchwrightError

from ...budget.services.budget import Budget
from ...budget.services.limits import Limit, Usage, measure
from ...cost.services.cost import CostMeter, now_utc
from ...placement.services.cards import offer_shape
from ...placement.services.effective import EffectiveValues
from ...placement.services.groups import allowed_cards
from ...placement.services.plan import FleetPlan, Pool
from ...placement.services.quarantine import QuarantineRules, strike_reason
from ...placement.services.resolve import Resolved
from ...placement.services.suppress import uncertain_create
from ...placement.services.unclaimed_rows import claim, own_unclaimed
from ...services.errors import ENVIRONMENT_MISMATCH
from ...services.live import LiveSource
from ...services.store import FleetStore, HostRecord, StrikeRecord, day_start, unknown_host
from ...settings import FleetSettings, LimitSettings
from ..drivers.gpu_provider.contract import (
    PULL_CREDENTIAL,
    CredentialedProvider,
    GpuProvider,
    Quote,
    Shape,
)
from ..drivers.host_join.contract import HostJoin, JoinKey
from .env import BROKER_TOKEN, BROKER_URL, HOST_ID, JOIN_KEY, JOIN_SERVER
from .manager import GpuFleetManager
from .own_rows import OwnRows, label_of_plan
from .reap import MachineReaper
from .rent import HostRenter

log = logging.getLogger("launchwright.gpu.fleet")

#: The providers of owned machines of a fleet with no budget.
OWNED = ("local-docker",)


@dataclass(frozen=True)
class ShapeQuote:
    shape: str
    provider: str
    quote: Quote | None
    error: str | None = None


def _check_environment(store: FleetStore, settings: FleetSettings) -> None:
    """Refuse a store of another environment. A store with none works as one shared store."""
    if settings.environment is None or store.environment == settings.environment:
        return
    if store.environment is not None:
        raise LaunchwrightError(
            ENVIRONMENT_MISMATCH,
            f"the fleet is in environment {settings.environment} and its store in "
            f"{store.environment}",
            context={"fleet": settings.environment, "store": store.environment},
        )
    log.warning(
        "the fleet store has no environment: its rows can hold hosts of another environment",
        extra={"environment": settings.environment},
    )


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
        limit: LimitSettings | None = None,
        live: LiveSource | None = None,
    ) -> None:
        self.manager = manager
        self.store = store
        self.settings = settings
        self.rows = OwnRows(store, settings)
        self.meter = meter or CostMeter(store, clock)
        self.budget = budget
        self.clock = clock
        #: Resolves the image digest of a pool with a ``gpu-image`` base (``images.py``).
        self.images = images
        #: A rent skips each offer on a machine that these rules hold in quarantine.
        self.quarantine = quarantine or QuarantineRules()
        #: Gives each host its join key. None: a host joins nothing.
        self.join = join
        self._destroys: int | None = None
        self._renter = HostRenter(self)
        self._reaper = MachineReaper(self)
        self._values = EffectiveValues(
            plan, limit, live, suppliers=(settings.default, *settings.drivers)
        )
        #: The plan, the limits and the settings in force.
        self.resolved: Resolved = self._resolve()
        _check_environment(store, settings)

    def _resolve(self) -> Resolved:
        budget = self.budget
        resolved = self._values.resolve(Limit() if budget is None else budget.file)
        if budget is not None:
            budget.limits = resolved.limits
        return resolved

    def use_budget(self, budget: Budget) -> None:
        """Put ``budget`` in place of the budget of this fleet, with the limits in force."""
        self.budget = budget
        self.resolved = self._resolve()

    @property
    def plan(self) -> FleetPlan:
        """The plan in force. A set plan replaces the plan of the file."""
        return self.resolved.plan

    @plan.setter
    def plan(self, plan: FleetPlan) -> None:
        self._values.plan = plan
        self.resolved = self._resolve()

    async def refresh(self) -> Resolved:
        """Read the live settings and resolve the values in force. A live source that never
        answered raises, so the caller rents nothing."""
        await self._values.read()
        self.resolved = self._resolve()
        return self.resolved

    @property
    def environment(self) -> str:
        """The name of the environment, or an empty text."""
        return self.store.environment or self.settings.environment or ""

    @property
    def owned(self) -> tuple[str, ...]:
        """The providers of owned machines, which count under no limit."""
        return OWNED if self.budget is None else self.budget.owned

    def measure(self, rows: Iterable[HostRecord]) -> Usage:
        """The use of the own hosts among ``rows``, the hosts of the UTC day."""
        own = self.rows.planned(rows)
        return measure(own, self.clock(), self.owned, environment=self.environment)

    async def usage(self) -> Usage:
        """The spend since 00:00 UTC and the live GPUs, per level and name."""
        return self.measure(await self.store.day_hosts(day_start(self.clock())))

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

    async def destroy(self, provider: GpuProvider, machine_id: str, label: str) -> None:
        """Destroy one machine, then remove its node and hand back its pull credential."""
        self._count_destroy(label)
        await asyncio.to_thread(provider.destroy, machine_id)
        await self.revoke(provider, label)

    async def revoke(self, provider: GpuProvider, label: str) -> None:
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

    async def discard_key(self, key: JoinKey | None, label: str) -> None:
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
        return label_of_plan(label, self.settings.own_prefix, self.plan.pools)

    def suppliers(self, shape: Shape, pool: Pool | None = None) -> list[str]:
        """The suppliers of ``pool`` when it names some, else those of ``shape``."""
        if pool is not None and pool.suppliers:
            return list(pool.suppliers)
        return list(shape.suppliers) or [self.settings.default]

    def pool_suppliers(self, pool: Pool) -> list[str]:
        return self.suppliers(self.plan.shape_of(pool), pool)

    def supplier_names(self) -> list[str]:
        """Every supplier of a shape or a pool of the plan, sorted."""
        names = {s for shape in self.plan.shapes.values() for s in self.suppliers(shape)}
        names.update(s for pool in self.plan.pools.values() for s in pool.suppliers)
        return sorted(names)

    def account_names(self) -> list[str]:
        """Every supplier that can hold a machine of this fleet, sorted: the configured drivers and
        the suppliers of the plan. A live setting never takes one of them out."""
        settings, file = self.settings, self._values.plan
        configured = {settings.default, *settings.drivers, *file.used_suppliers()}
        return sorted({*configured, *self.supplier_names()})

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

    async def join_key(self, label: str) -> JoinKey | None:
        """A new join key for the host ``label``, or None."""
        if self.join is None:
            return None
        return await asyncio.to_thread(self.join.key, label)

    async def rent(
        self, pool_name: str, *, count: int = 1, purpose: str | None = None
    ) -> list[HostRecord]:
        """Rent ``count`` hosts for a pool. Raise ``gpu.budget.over`` at the daily cap, and
        ``gpu.limit.reached`` when no offer fits the limits. The planner never releases a host with
        a ``purpose`` for demand, idle time or ``max``: the caller releases it."""
        await self.refresh()
        await claim(self, await own_unclaimed(self))
        pool = self.plan.pool(pool_name)
        return [await self._renter.rent(pool, purpose) for _ in range(count)]

    async def strike(self, host: HostRecord) -> None:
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

    async def release(self, host_id: str, reason: str = "released") -> HostRecord:
        """Destroy the machine of a host, mark the host released and write its cost row."""
        host = await self._host(host_id)
        if not host.live:
            return host
        machine_id = host.machine_id
        if uncertain_create(host):
            machine_id = await self.find_machine(host)
        if machine_id:
            provider = self.manager.driver(host.provider)
            current = await asyncio.to_thread(provider.status, machine_id)
            if current is not None and current.label != host.label:
                await self.store.update_host(
                    host_id, state="dead", released_at=self.clock(), release_reason="label mismatch"
                )
                raise LaunchwrightError(
                    "gpu.fleet.label_mismatch",
                    f"machine {machine_id} has another label than host {host.label}; "
                    "it is not destroyed",
                    context={"host": host_id, "machine": machine_id, "label": current.label},
                )
            await self.destroy(provider, machine_id, host.label)
        at = self.clock()
        # A beat can set the ready time while the destroy runs: the strike reads the row again.
        current_row = await self._host(host_id)
        await self.strike(replace(current_row, released_at=at, release_reason=reason))
        released = await self.store.update_host(
            host_id, state="released", released_at=at, release_reason=reason
        )
        await self.meter.record_machine(released)
        return released

    async def find_machine(self, host: HostRecord) -> str | None:
        """The id of the machine that carries the label of ``host`` at its supplier, or None."""
        provider = self.manager.driver(host.provider)
        listed = await asyncio.to_thread(provider.list, host.label)
        return next((m.id for m in listed if m.label == host.label), None)

    async def drain(self, host_id: str) -> HostRecord:
        """Mark a host to drain. Its next beat tells the agent to finish its calls."""
        host = await self._host(host_id)
        if not host.live or host.drain:
            return host
        return await self.store.update_host(host_id, drain=True)

    async def own_hosts(self) -> list[HostRecord]:
        """The live hosts of this environment. The hosts of another environment in the same
        database stay out. A row of before the environments counts by its label."""
        old = [h for h in await own_unclaimed(self) if h.live]
        return [*old, *self.rows.labelled(await self.store.hosts())]

    async def planned_hosts(self) -> list[HostRecord]:
        """The live hosts that count for the plan, the limits and the watchdog."""
        return self.rows.planned(await self.store.hosts())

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
            pools = [p for p in self.plan.pools.values() if p.shape == name]
            carded = next((p for p in pools if allowed_cards(self.plan, p) is not None), None)
            for supplier in self.suppliers(shape, carded):
                asked = shape if carded is None else offer_shape(self.plan, carded, supplier)
                try:
                    quote = await asyncio.to_thread(self.manager.driver(supplier).quote, asked)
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
            return await self._reaper.reap()
        finally:
            if own:
                self.end_pass()

    def begin_pass_if_none(self) -> bool:
        if self._destroys is not None:
            return False
        self.begin_pass()
        return True

    async def _host(self, host_id: str) -> HostRecord:
        """The own host ``host_id``. A row of before the environments is claimed first."""
        host = await self.store.get_host(host_id)
        if host is None:
            await claim(self, [h for h in await own_unclaimed(self) if h.id == host_id])
            host = await self.store.get_host(host_id)
        if host is None:
            raise unknown_host(host_id)
        return host
