"""The report of one pass: the state row of the environment, the limit events and the waiting jobs.

Only the runner that holds the placement lease reports. ``since`` and ``error`` of a pool come from
the row of the pass before, so a restart and another replica keep them.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import datetime
from typing import TYPE_CHECKING

from launchwright.kernel import EventBus

from ...services.errors import (
    CAPACITY,
    GROUP_NO_CARDS,
    LIMIT_REACHED,
    NO_CREDIT,
    NO_OFFER,
)
from ...services.events import emit_limits
from ...services.fleet_state import (
    HostView,
    PoolReport,
    fleet_state,
    read_view,
    waits_for_image,
)
from ...services.store import FleetStateRow, HostRecord
from .lease import JobsHold
from .limit_stops import grace_end
from .plan import FleetPlan
from .reconcile import PoolDemand, ServiceLoad, Target, in_use, with_use
from .rent_blocks import RentBlock, rent_block
from .suppress import SUPPRESSED, Suppression
from .waiting_jobs import WaitingJobs

if TYPE_CHECKING:
    from ...fleet.services.fleet import Fleet

NO_CAPACITY = "gpu.fleet.no_capacity"
#: Why a pool cannot rent, by the error of its rent.
REASONS: Mapping[str, str] = {
    NO_CREDIT: "no_credit",
    CAPACITY: "no_capacity",
    NO_OFFER: "no_capacity",
    NO_CAPACITY: "no_capacity",
    GROUP_NO_CARDS: "no_card",
    LIMIT_REACHED: "limit",
    "gpu.budget.over": "limit",
    SUPPRESSED: "suppressed",
}
#: The errors that no supplier gave.
_OWN_ERRORS = (GROUP_NO_CARDS, LIMIT_REACHED, "gpu.budget.over", SUPPRESSED)


@dataclass(frozen=True)
class RentError:
    """The error that ended the rent of a pool in this pass."""

    code: str
    message: str
    limit: str | None = None

    @property
    def reason(self) -> str | None:
        return "share" if self.limit == "share" else REASONS.get(self.code)


@dataclass
class PassNotes:
    """What a pass saw and did, for its report."""

    demand: Mapping[str, PoolDemand] = field(default_factory=dict)
    loads: Mapping[str, ServiceLoad] = field(default_factory=dict)
    targets: dict[str, Target] = field(default_factory=dict)
    suppressed: Mapping[str, Suppression] = field(default_factory=dict)
    errors: dict[str, RentError] = field(default_factory=dict)
    rented: set[str] = field(default_factory=set)
    jobs: JobsHold = field(default_factory=JobsHold)
    unclaimed: int = 0
    #: True when the pass source failed and the values of an earlier pass hold.
    stale: bool = False


def waiting_jobs(plan: FleetPlan, loads: Mapping[str, ServiceLoad]) -> dict[str, int]:
    """The due queued jobs per group. A job with no group counts for the group of its pool."""
    found = {pool.group: 0 for pool in plan.pools.values()}
    for service, load in loads.items():
        pool = plan.pool_of_service(service)
        if pool is not None:
            found[pool.group] += load.queued
        for group, part in load.groups.items():
            if group in found:
                found[group] += part.queued
    return found


def _before(row: FleetStateRow | None) -> dict[str, Mapping[str, object]]:
    """The pool rows of the last state, by name."""
    return {str(pool["name"]): pool for pool in read_view(row).state.get("pools", ())}


def pool_report(
    name: str,
    notes: PassNotes,
    block: RentBlock | None,
    before: Mapping[str, object],
    now: datetime,
    live: int = 0,
) -> PoolReport:
    """The report of one pool with ``live`` hosts: a block, else a suppression, else the error of
    this pass."""
    target, failed = notes.targets.get(name), notes.errors.get(name)
    reason: str | None = None
    text: str | None = None
    if block is not None:
        reason, text = block.reason, block.text
    elif name in notes.suppressed:
        held = notes.suppressed[name]
        reason = "suppressed"
        text = f"{held.failures} rents failed in a row, no rent until {held.until.isoformat()}"
    elif failed is not None:
        reason, text = failed.reason, failed.message
    asked = notes.demand.get(name, PoolDemand()).want
    cut = None if target is None else target.cut
    if cut is None and asked and asked > live and text is not None:
        cut = f"want {asked}: {text}"
    error = before.get("error")
    if failed is not None and failed.code not in _OWN_ERRORS:
        error = f"{failed.code}: {failed.message}"
    elif name in notes.rented:
        error = None
    since: datetime | None = None
    if reason is not None:
        began = before.get("since")
        same = before.get("reason") == reason and isinstance(began, str)
        since = datetime.fromisoformat(str(began)) if same else now
    return PoolReport(
        want=None if target is None else target.want,
        cut=cut,
        reason=reason,
        text=text,
        since=since,
        error=None if error is None else str(error),
    )


def _lines(notes: PassNotes) -> list[str]:
    """The lines of the state for the operator."""
    lines = [
        f"pool {name}: {target.cut}"
        for name, target in notes.targets.items()
        if target.cut is not None and (asked := notes.demand.get(name)) is not None and asked.want
    ]
    if notes.stale:
        lines.append("the pass source failed: the last values hold and this pass rents nothing")
    if notes.jobs.owner is not None:
        lines.append(
            f"environment {notes.jobs.owner} places the job table {notes.jobs.table}, so this one "
            "rents nothing"
        )
    return lines


def host_views(fleet: Fleet, hosts: Sequence[HostRecord]) -> list[HostView]:
    """``hosts`` as the state shows them, with the values in force of ``fleet``."""
    return [
        HostView(
            replace(host, stop_at=grace_end(host, fleet.resolved.limits)),
            busy=host.at_work,
            owned=host.provider in fleet.owned,
            waits_for_image=waits_for_image(host, fleet.resolved),
        )
        for host in hosts
    ]


class PassReporter:
    """Writes the report of each pass of ``fleet``. ``waiting`` ends the jobs of a stopped group."""

    def __init__(
        self,
        fleet: Fleet,
        *,
        events: EventBus | None = None,
        waiting: WaitingJobs | None = None,
        interval_seconds: float = 30.0,
    ) -> None:
        self.fleet = fleet
        self.events = events
        self.waiting = waiting
        self.interval_seconds = interval_seconds

    async def report(self, notes: PassNotes, now: datetime) -> None:
        fleet, resolved = self.fleet, self.fleet.resolved
        plan, limits = resolved.plan, resolved.limits
        hosts = with_use(await fleet.planned_hosts(), in_use(notes.demand))
        usage = await fleet.usage()
        before = _before(await fleet.store.read_state())
        reports: dict[str, PoolReport] = {}
        for pool in plan.pools.values():
            suppliers = fleet.pool_suppliers(pool)
            block = rent_block(plan, pool, limits, usage, suppliers, fleet.owned)
            last = before.get(pool.name, {})
            live = sum(1 for host in hosts if host.pool == pool.name)
            reports[pool.name] = pool_report(pool.name, notes, block, last, now, live)
        state = fleet_state(
            environment=fleet.environment,
            at=now,
            interval_seconds=self.interval_seconds,
            resolved=resolved,
            usage=usage,
            hosts=host_views(fleet, hosts),
            pools=reports,
            unclaimed_rows=notes.unclaimed,
            waiting=waiting_jobs(plan, notes.loads),
            notes=_lines(notes),
            default_supplier=fleet.settings.default,
        )
        table = notes.jobs.table if notes.jobs.held else None
        await emit_limits(self.events, fleet.store, limits, usage, now)
        await fleet.store.write_state(now, state, table)
        if self.waiting is not None and notes.jobs.held:
            row = FleetStateRow(fleet.environment, now, table, state)
            await self.waiting.fail(plan, read_view(row))
