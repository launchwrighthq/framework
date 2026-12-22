"""The placement runner: read the load, the hosts and the budget, reconcile, apply the actions.

With ``copies`` (a ``CopyHosts``) and ``models`` in the plan, a pass also places model copies:

1. ``reconcile`` runs on the load of the services without a model, so it keeps the warm, min,
   max and idle rules of each pool. At a limit of the environment the pass stops there.
2. ``plan_copies`` runs on the running hosts that the pass does not release, with the asks of
   the models. Its unloads come first, then its loads.
3. A copy with no room rents a host (``copy_rents``) only after its oldest queued call waited
   ``rent_after_seconds`` of its pool. The VRAM of a rented host that does not run yet counts as
   room, and the pool ``max`` caps the rents.

With a ``lease``, a pass runs only while this runner holds the placement owner lease (``lease.py``);
another runner of the environment plans and applies nothing. A pool with repeated failed rents
(``suppress.py``) gets no ``Rent`` until its suppression ends: the step gives an ``Applied`` with
``gpu.placement.rent_suppressed``. With ``jobs``, only the environment that holds the job table
rents. The runner logs a repeated error of a pool once, and each pass still returns it.

With ``passes`` (``passes.py``), each pass first reads the values of the project, then the live
settings. It stops what a limit stops (``limit_stops.py``), plans the rest and writes its report
(``pass_report.py``). ``run_once(hold=True)`` applies no ``Release`` and no ``Drain`` of the plan:
the control loop holds them in its grace after a gap. The stops of a limit still run. When the pass
source fails after an earlier read, its last values hold, and the pass applies only those stops.
"""

from __future__ import annotations

import logging
from collections.abc import Callable, Mapping, Sequence
from dataclasses import replace
from datetime import datetime, timedelta
from typing import TYPE_CHECKING

from launchwright.kernel import EventBus, LaunchwrightError
from launchwright.queue import QueueDriver

from ...budget.services.budget import Budget
from ...cost.services.cost import now_utc
from ...services.errors import GROUP_NO_CARDS, JOBS_OWNED, LIMIT_REACHED
from ...services.store import HostRecord
from .copies import CopyHosts, CopyRules, copy_steps
from .lease import JobsHold, JobsLease, PlacementLease
from .limit_stops import environment_stop, hit_text, limit_steps
from .loads import LoadSource
from .pass_report import PassNotes, PassReporter, RentError
from .passes import PassSource, apply_values, read_values
from .plan import Pool
from .reconcile import (
    Drain,
    PoolDemand,
    Release,
    Rent,
    Resume,
    Stop,
    StopAll,
    current_hosts,
    in_use,
    planned,
    pool_loads,
    pool_target,
    reconcile,
    with_use,
)
from .rent_blocks import rent_block
from .steps import Applied, Step, StepApplier, failed, jobs_owned
from .suppress import SUPPRESSED, Suppression, SuppressRules, suppressions
from .unclaimed_rows import claim_unclaimed
from .waiting_jobs import WaitingJobs

if TYPE_CHECKING:
    from ...fleet.services.fleet import Fleet

__all__ = ["SUPPRESSED", "Applied", "PlacementRunner", "Step"]

log = logging.getLogger("launchwright.gpu.placement")

#: The errors of a rent that repeat in each pass until their cause ends.
_REPEATING = (SUPPRESSED, LIMIT_REACHED, JOBS_OWNED, GROUP_NO_CARDS, "gpu.budget.over")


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
        jobs: JobsLease | None = None,
        events: EventBus | None = None,
        queue: QueueDriver | None = None,
        interval_seconds: float = 30.0,
    ) -> None:
        self.fleet = fleet
        self.loads = loads
        if budget is not None:
            fleet.use_budget(budget)
        self.clock = clock
        self.copies = copies
        self.copy_rules = copy_rules or CopyRules()
        self.lease = lease
        self.jobs = jobs
        self.suppress = suppress or SuppressRules()
        self.passes = passes
        #: What the project needs from the pools in this pass.
        self.demand: Mapping[str, PoolDemand] = {}
        #: The errors of the last pass that belong to no step.
        self.problems: list[LaunchwrightError] = []
        #: The last repeating error that this process logged, by pool. A log filter only: another
        #: replica logs the same error once too.
        self._logged: dict[str, str] = {}
        #: Whether the last pass held the lease. None before the first pass.
        self.owner: bool | None = None
        #: Whether this runner read its pass source once.
        self._read = False
        self._steps = StepApplier(fleet, copies)
        self._notes = PassNotes()
        self._reporter = PassReporter(
            fleet,
            events=events,
            waiting=None if queue is None else WaitingJobs(queue, self._runs_at_a_limit),
            interval_seconds=interval_seconds,
        )

    @property
    def budget(self) -> Budget | None:
        """The budget of the fleet. A fleet has one at most."""
        return self.fleet.budget

    @property
    def suppressed(self) -> Mapping[str, Suppression]:
        """The pools that rent nothing, as of the last ``plan``."""
        return self._steps.suppressed

    def _runs_at_a_limit(self, pool: Pool) -> bool:
        """True for a pool of an owned provider: only its own mode stops its rents."""
        suppliers = self.fleet.pool_suppliers(pool)
        return pool.mode == "run" and bool(set(suppliers) & set(self.fleet.owned))

    async def plan(self) -> list[Step]:
        """Every step of a pass on the hosts of this moment. It changes nothing."""
        hosts, now = await self._hosts(), self.clock()
        stops = await self._limit_steps(hosts, now)
        return [*stops, *await self._placement_steps(self._rest(hosts, stops), stops, now)]

    async def _hosts(self) -> list[HostRecord]:
        return with_use(await self.fleet.planned_hosts(), in_use(self.demand))

    async def _limit_steps(self, hosts: Sequence[HostRecord], now: datetime) -> list[Step]:
        fleet = self.fleet
        limits, usage = fleet.resolved.limits, await fleet.usage()
        hit, text = environment_stop(limits, usage), ""
        if hit is not None:
            text = hit_text(hit)
            if hit.kind == "daily" and fleet.budget is not None:
                text = f"daily budget: {(await fleet.budget.check()).line()}"
        return [*limit_steps(fleet.plan, limits, usage, hosts, now, text)]

    def _rest(self, hosts: Sequence[HostRecord], stops: Sequence[Step]) -> list[HostRecord]:
        """The hosts that serve after ``stops``."""
        gone = {s.host_id for s in stops if isinstance(s, Release | Stop)}
        if any(isinstance(s, StopAll) for s in stops):
            gone |= {h.id for h in hosts if h.provider not in self.fleet.owned}
        back = {s.host_id for s in stops if isinstance(s, Resume)}
        return [replace(h, stop_at=None) if h.id in back else h for h in hosts if h.id not in gone]

    async def _placement_steps(
        self, hosts: Sequence[HostRecord], stops: Sequence[Step], now: datetime
    ) -> list[Step]:
        plan, notes = self.fleet.plan, self._notes
        kinds = sorted({s for p in plan.pools.values() for s in p.services})
        loads = await self.loads.loads(kinds)
        copies = self.copies if plan.models else None
        # The copy planner places the jobs of a model.
        driving = {k: v for k, v in loads.items() if copies is None or k not in plan.models}
        steps = reconcile(
            plan, driving, hosts, now, demand=self.demand, owned=self.fleet.owned
        )
        counted = planned(hosts)
        notes.loads = loads
        notes.targets = {
            pool.name: pool_target(
                pool,
                pool_loads(plan, pool, driving),
                current_hosts(pool, counted),
                self.demand.get(pool.name, PoolDemand()),
            )
            for pool in plan.pools.values()
        }
        await self._suppress(now)
        notes.suppressed = self.suppressed
        every: list[Step] = [*steps]
        if copies is not None and not any(isinstance(s, StopAll) for s in stops):
            every += await copy_steps(
                copies, plan, loads, hosts, steps, now, self.copy_rules, self.demand
            )
        return await self._allowed(every)

    async def _allowed(self, steps: Sequence[Step]) -> list[Step]:
        """``steps`` without the rents that cannot start. The state of the pass says why."""
        if not any(isinstance(s, Rent) for s in steps):
            return list(steps)
        fleet, usage = self.fleet, await self.fleet.usage()
        limits, jobs = fleet.resolved.limits, self._steps.jobs
        waits = not jobs.held and jobs.owner is None

        def starts(name: str) -> bool:
            pool = fleet.plan.pool(name)
            suppliers = fleet.pool_suppliers(pool)
            block = rent_block(fleet.plan, pool, limits, usage, suppliers, fleet.owned)
            return not waits and block is None

        return [s for s in steps if not isinstance(s, Rent) or starts(s.pool)]

    async def _suppress(self, now: datetime) -> None:
        since = now - timedelta(seconds=self.suppress.window_seconds)
        recent = await self.fleet.store.hosts(live=False, since=since)
        self._steps.suppressed = suppressions(recent, now, self.suppress)

    async def apply(self, actions: Sequence[Step]) -> list[Applied]:
        results: list[Applied] = []
        for action in actions:
            try:
                done = await self._steps.apply(action)
            except LaunchwrightError as error:
                done = failed(action, error)
            self._note(done)
            results.append(done)
        return results

    def _note(self, done: Applied) -> None:
        """Keep the result of a rent for the report, and log a failure."""
        action, notes = done.action, self._notes
        if isinstance(action, Rent):
            if done.hosts:
                notes.rented.add(action.pool)
                self._logged.pop(action.pool, None)
            if done.error is not None:
                kind = done.detail.get("limit")
                limit = None if kind is None else str(kind)
                notes.errors[action.pool] = RentError(done.error, done.message or "", limit)
        if done.error is not None and self._log_once(done):
            log.warning(
                "placement action failed",
                extra={"action": type(action).__name__, "code": done.error},
            )

    def _log_once(self, done: Applied) -> bool:
        """False for a repeating error that this runner logged before. Each pass repeats the step
        until the cause ends, and one pool then fills the log."""
        if done.error not in _REPEATING or not isinstance(done.action, Rent):
            return True
        mark = f"{done.error} {done.detail.get('until', '')}"
        if self._logged.get(done.action.pool) == mark:
            return False
        self._logged[done.action.pool] = mark
        return True

    async def take_lease(self) -> bool:
        """True when this runner may act: it has no lease, or it holds the lease now."""
        before, self.owner = self.owner, None
        held = True if self.lease is None else await self.lease.acquire()
        if not held and before is not False:
            log.info("gpu.placement.owner_elsewhere: another runner holds the placement lease")
        self.owner = held
        return held

    async def _hold_jobs(self) -> JobsHold:
        """The jobs lease of this pass. A replica of this environment that still holds it is no
        error: this runner waits for it."""
        if self.jobs is None:
            return JobsHold()
        table = self.jobs.table
        if await self.jobs.acquire():
            return JobsHold(True, table)
        owner = await self.fleet.store.jobs_owner(table)
        return JobsHold(False, table, None if owner == self.fleet.environment else owner)

    async def close(self) -> None:
        """Give the leases back, so another runner takes over at its next pass."""
        if self.jobs is not None:
            await self.jobs.release()
        if self.lease is not None:
            await self.lease.release()
        self.owner = None

    async def read_passes(self) -> bool:
        """Put the values of the pass source and the live settings in force. False when the source
        failed: its last values stay, and the error is in ``problems``. An error before the first
        good read raises."""
        fresh = True
        if self.passes is not None:
            try:
                values = await read_values(self.passes)
            except LaunchwrightError as error:
                if not self._read:
                    raise
                self.problems.append(error)
                fresh = False
            else:
                apply_values(values, self.fleet, self.budget)
                self.demand, self._read = values.demand, True
        await self.fleet.refresh()
        return fresh

    async def run_once(self, *, hold: bool = False) -> list[Applied]:
        """One pass. The fleet destroys at most ``maxDestroys`` machines in it; a release past
        the cap gives an ``Applied`` with ``gpu.fleet.destroy_cap`` and waits for the next pass.
        Without the lease, the pass does nothing and gives no step. ``hold`` drops every
        ``Release`` and ``Drain`` of the plan; the stops of a limit and the rents still run."""
        self.problems = []
        fresh = await self.read_passes()
        if not await self.take_lease():
            if self.jobs is not None:
                await self.jobs.release()
            return []
        jobs = await self._hold_jobs()
        if jobs.owner is not None:
            self.problems.append(jobs_owned(jobs))
        self._steps.jobs, self._steps.used = jobs, in_use(self.demand)
        self._notes = PassNotes(demand=self.demand, jobs=jobs, stale=not fresh)
        self._notes.unclaimed = await claim_unclaimed(self.fleet, places_jobs=jobs.held)
        own = self.fleet.begin_pass_if_none()
        try:
            held = (Release, Drain) if hold else ()
            applied = await self._run_steps(held if fresh else (Release, Drain, Rent))
        finally:
            if own:
                self.fleet.end_pass()
        try:
            await self._reporter.report(self._notes, self.clock())
        except LaunchwrightError as error:
            self.problems.append(error)
        return applied

    async def _run_steps(self, held: tuple[type[object], ...]) -> list[Applied]:
        """The stops of the limits, then the steps of the plan without the types in ``held``."""
        now, used = self.clock(), self._steps.used
        hosts: list[HostRecord] = []
        for host in await self._hosts():
            if host.id in used:
                # The idle time of a host in use starts when the project stops naming it.
                await self.fleet.store.update_host(host.id, last_work_at=now)
                host = replace(host, last_work_at=now)
            hosts.append(host)
        stops = await self._limit_steps(hosts, now)
        applied = await self.apply(stops)
        steps = await self._placement_steps(self._rest(hosts, stops), stops, now)
        return applied + await self.apply([s for s in steps if not isinstance(s, held)])
