"""The placement runner: read the load, the hosts and the budget, reconcile, apply the actions.

With ``copies`` (a ``CopyHosts``) and ``models`` in the plan, a pass also places model copies:

1. ``reconcile`` runs on the load of the services without a model, so it keeps the warm, min,
   max and idle rules of each pool. At the budget cap the pass stops there.
2. ``plan_copies`` runs on the running hosts that the pass does not release, with the asks of
   the models. Its unloads come first, then its loads.
3. A copy with no room rents a host (``copy_rents``) only after its oldest queued call waited
   ``rent_after_seconds`` of its pool. The VRAM of a rented host that does not run yet counts as
   room, and the pool ``max`` caps the rents.

With a ``lease``, a pass runs only while this runner holds the placement owner lease (``lease.py``);
another runner of the environment plans and applies nothing. A pool with repeated failed rents
(``suppress.py``) gets no ``Rent`` until its suppression ends: the step gives an ``Applied`` with
``gpu.placement.rent_suppressed``. The runner logs that step once per suppression, and each
pass still returns it.

With ``passes`` (a ``PassSource``, ``passes.py``), each pass first reads the plan, the daily cap
and the broker URL. ``run_once(hold=True)`` applies no ``Release`` and no ``Drain``: the control
loop holds them in its grace after a gap.
"""

from __future__ import annotations

import logging
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import TYPE_CHECKING

from launchwright.kernel import LaunchwrightError

from ...budget.services.budget import Budget
from ...cost.services.cost import now_utc
from ...services.store import HostRecord
from .copies import CopyHosts, CopyRules, Load, Unload, copy_rents, plan_copies, service_asks
from .lease import PlacementLease
from .loads import LoadSource
from .passes import PassSource, apply_values, read_values
from .reconcile import Action, Drain, Release, Rent, ServiceLoad, StopAll, reconcile
from .suppress import Suppression, SuppressRules, suppressions

if TYPE_CHECKING:
    from ...fleet.services.fleet import Fleet

log = logging.getLogger("launchwright.gpu.placement")

SUPPRESSED = "gpu.placement.rent_suppressed"

type Step = Action | Load | Unload
"""One step of a pass: a fleet action, or a copy load or unload."""


@dataclass(frozen=True)
class Applied:
    """The result of one step. ``hosts`` are the host ids it rented, released, loaded or
    unloaded."""

    action: Step
    hosts: tuple[str, ...] = ()
    error: str | None = None
    detail: dict[str, object] = field(default_factory=dict)

    @property
    def ok(self) -> bool:
        return self.error is None


class PlacementRunner:
    """One reconcile pass per ``run_once``. An action that fails does not stop the others."""

    def __init__(
        self,
        fleet: Fleet,
        loads: LoadSource,
        budget: Budget | None = None,
        clock: Callable[[], datetime] = now_utc,
        *,
        copies: CopyHosts | None = None,
        copy_rules: CopyRules | None = None,
        lease: PlacementLease | None = None,
        suppress: SuppressRules | None = None,
        passes: PassSource | None = None,
    ) -> None:
        self.fleet = fleet
        self.loads = loads
        self.budget = budget
        self.clock = clock
        self.copies = copies
        self.copy_rules = copy_rules or CopyRules()
        self.lease = lease
        self.suppress = suppress or SuppressRules()
        self.passes = passes
        #: The pools that rent nothing, as of the last ``plan``.
        self.suppressed: Mapping[str, Suppression] = {}
        #: The end of the suppression that this process logged last, by pool. A log filter
        #: only: another replica logs the same suppression once too.
        self._logged: dict[str, str] = {}
        #: Whether the last pass held the lease. None before the first pass.
        self.owner: bool | None = None

    async def plan(self) -> list[Step]:
        plan = self.fleet.plan
        kinds = sorted({s for p in plan.pools.values() for s in p.services})
        loads = await self.loads.loads(kinds)
        hosts = await self.fleet.store.hosts()
        state = await self.budget.check() if self.budget is not None else None
        now = self.clock()
        copies = self.copies if plan.models else None
        pool_loads = {k: v for k, v in loads.items() if copies is None or k not in plan.models}
        steps: list[Step] = list(reconcile(plan, pool_loads, hosts, now, state))
        await self._suppress(now)
        if copies is None or any(isinstance(s, StopAll) for s in steps):
            return steps
        return steps + await self._copy_steps(copies, loads, hosts, steps, now)

    async def _suppress(self, now: datetime) -> None:
        since = now - timedelta(seconds=self.suppress.window_seconds)
        recent = await self.fleet.store.hosts(live=False, since=since)
        self.suppressed = suppressions(recent, now, self.suppress)

    async def _copy_steps(
        self,
        copies: CopyHosts,
        loads: Mapping[str, ServiceLoad],
        hosts: Sequence[HostRecord],
        fleet_steps: Sequence[Step],
        now: datetime,
    ) -> list[Step]:
        plan = self.fleet.plan
        released = {s.host_id for s in fleet_steps if isinstance(s, Release | Drain)}
        running = [
            h for h in hosts if h.state == "running" and not h.drain and h.id not in released
        ]
        result = plan_copies(
            await copies.rooms(running), service_asks(plan, loads), now, self.copy_rules
        )
        live: dict[str, int] = {}
        starting: dict[str, int] = {}
        for h in hosts:
            if h.live and not h.drain:
                live[h.pool] = live.get(h.pool, 0) + 1
                if h.state != "running":
                    starting[h.pool] = starting.get(h.pool, 0) + 1
        for s in fleet_steps:
            if isinstance(s, Rent):
                starting[s.pool] = starting.get(s.pool, 0) + s.count
                live[s.pool] = live.get(s.pool, 0) + s.count
        room = {name: max(0, p.max - live.get(name, 0)) for name, p in plan.pools.items()}

        def waited(service: str) -> bool:
            pool = plan.pool_of_service(service)
            oldest = loads.get(service, ServiceLoad()).oldest_queued_seconds
            return pool is not None and (oldest or 0.0) >= pool.rent_after_seconds

        needs = [n for n in result.needs if waited(n.service)]
        rents = copy_rents(plan, needs, starting=starting, room=room)
        return [*result.unloads, *result.loads, *rents]

    async def apply(self, actions: Sequence[Step]) -> list[Applied]:
        results: list[Applied] = []
        for action in actions:
            try:
                results.append(await self._apply(action))
            except LaunchwrightError as error:
                if self._log_once(error):
                    log.warning(
                        "placement action failed",
                        extra={"action": type(action).__name__, "code": error.code},
                    )
                results.append(Applied(action, error=error.code, detail=dict(error.context)))
        return results

    def _log_once(self, error: LaunchwrightError) -> bool:
        """False for a suppression that this runner logged before. Each pass repeats the step
        until the suppression ends, and one pool then fills the log."""
        if error.code != SUPPRESSED:
            return True
        pool, until = str(error.context["pool"]), str(error.context["until"])
        if self._logged.get(pool) == until:
            return False
        self._logged[pool] = until
        return True

    async def _apply(self, action: Step) -> Applied:
        if isinstance(action, Load | Unload):
            if self.copies is None:
                raise LaunchwrightError(
                    "gpu.placement.action", f"a copy step needs CopyHosts: {action!r}"
                )
            if isinstance(action, Load):
                await self.copies.load(action.host_id, action.service)
            else:
                await self.copies.unload(action.host_id, action.service)
            return Applied(action, (action.host_id,))
        if isinstance(action, Rent):
            held = self.suppressed.get(action.pool)
            if held is not None:
                raise LaunchwrightError(
                    SUPPRESSED,
                    f"pool {action.pool} failed {held.failures} rents in a row; no rent until "
                    f"{held.until.isoformat()}",
                    context={
                        "pool": action.pool,
                        "failures": held.failures,
                        "until": held.until.isoformat(),
                    },
                )
            rented = await self.fleet.rent(action.pool, count=action.count)
            return Applied(action, tuple(h.id for h in rented))
        if isinstance(action, Release):
            released = await self.fleet.release(action.host_id, action.reason)
            return Applied(action, (released.id,))
        if isinstance(action, Drain):
            drained = await self.fleet.drain(action.host_id)
            return Applied(action, (drained.id,))
        if isinstance(action, StopAll):
            log.error("GPU fleet stop", extra={"reason": action.reason})
            released_all = await self.fleet.down(action.reason)
            return Applied(action, tuple(h.id for h in released_all))
        raise LaunchwrightError("gpu.placement.action", f"unknown action {action!r}")

    async def take_lease(self) -> bool:
        """True when this runner may act: it has no lease, or it holds the lease now."""
        held = True if self.lease is None else await self.lease.acquire()
        if not held and self.owner is not False:
            log.info("gpu.placement.owner_elsewhere: another runner holds the placement lease")
        self.owner = held
        return held

    async def close(self) -> None:
        """Give the lease back, so another runner takes over at its next pass."""
        if self.lease is not None:
            await self.lease.release()
        self.owner = None

    async def read_passes(self) -> None:
        """Put the values of the pass source in force. A source error raises, and the last
        values stay."""
        if self.passes is not None:
            apply_values(await read_values(self.passes), self.fleet, self.budget)

    async def run_once(self, *, hold: bool = False) -> list[Applied]:
        """One pass. The fleet destroys at most ``maxDestroys`` machines in it; a release past
        the cap gives an ``Applied`` with ``gpu.fleet.destroy_cap`` and waits for the next pass.
        Without the lease, the pass does nothing and gives no step. ``hold`` drops every
        ``Release`` and ``Drain``; a ``StopAll`` and the rents still run."""
        await self.read_passes()
        if not await self.take_lease():
            return []
        own = self.fleet.begin_pass_if_none()
        try:
            steps = await self.plan()
            if hold:
                steps = [s for s in steps if not isinstance(s, Release | Drain)]
            return await self.apply(steps)
        finally:
            if own:
                self.fleet.end_pass()
