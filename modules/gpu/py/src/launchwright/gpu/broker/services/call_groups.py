"""The group of a typed call: who may claim it, and when a limit refuses its submit.

A call with a group carries the affinity of the group, so only a machine of that group claims it.
The broker reads the state row that the control process writes, and resolves no setting itself.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime
from typing import TYPE_CHECKING

import sqlalchemy as sa
from launchwright.kernel import LaunchwrightError
from sqlalchemy.engine import Connection
from sqlalchemy.orm import Session

from ...budget.services.limits import DEFAULT_GROUP
from ...cost.services.cost import now_utc
from ...services.affinity import group_affinity
from ...services.errors import GROUP_NO_POOL, LIMIT_REACHED
from ...services.fleet_state import StateView, read_view
from ...services.store import FleetStateRow, FleetStore, HostRecord
from ...tables import gpu_tables

if TYPE_CHECKING:
    # The placement package imports the broker wire through the agent, so this import waits.
    from ...placement.services.plan import FleetPlan, Pool

#: A process reads the state row at most once in this many seconds.
STATE_SECONDS = 5.0
NO_GROUPS = "gpu.call.groups"


class StateCache:
    """The state of the environment of ``store``. A replica keeps only a copy that it can read
    again."""

    def __init__(
        self,
        store: FleetStore,
        clock: Callable[[], datetime] = now_utc,
        seconds: float = STATE_SECONDS,
    ) -> None:
        self.store = store
        self.clock = clock
        self.seconds = seconds
        self._view = StateView()
        self._read_at: datetime | None = None

    async def view(self) -> StateView:
        now = self.clock()
        last = self._read_at
        if last is None or (now - last).total_seconds() >= self.seconds:
            self._view = read_view(await self.store.read_state())
            self._read_at = now
        return self._view


@dataclass(frozen=True)
class CallGroups:
    """The plan and the fleet state at ``at``, for the group rules of a submit."""

    plan: FleetPlan | None = None
    view: StateView = field(default_factory=StateView)
    at: datetime = field(default_factory=now_utc)

    def affinity(self, service: str, group: str | None) -> str | None:
        """The affinity of a call of ``group``. Raise ``gpu.group.no_pool`` when no pool of the
        group serves ``service``."""
        if group is None:
            return None
        if self.plan is None or self.plan.pool_of_service(service, group) is None:
            raise LaunchwrightError(
                GROUP_NO_POOL,
                f"group {group} has no pool that serves {service}",
                context={"group": group, "service": service},
            )
        return group_affinity(group)

    def guard(self, service: str, group: str | None) -> None:
        """Raise ``gpu.limit.reached`` when a limit stops the group, the group fails its jobs at a
        limit, and no live machine takes the call. A call with no group belongs to the group of
        its pool. A stale state refuses nothing: the control process judges the job later."""
        if self.plan is None or self.view.stale(self.at):
            return
        pool = self.plan.pool_of_service(service, group)
        if pool is None or self.view.queued(pool.group) != "fail":
            return
        limit = self.view.blocking_limit(pool.group)
        own_only = [p.name for p in self.plan.pools.values() if p.own_jobs_only]
        if limit is None or self.view.serves(service, group, own_jobs_only=own_only):
            return
        shared = limit["reached"] == "share"
        raise LaunchwrightError(
            LIMIT_REACHED,
            f"the GPU limit is reached: {limit['text']}",
            context={
                "level": "share" if shared else limit["level"],
                "name": limit["name"],
                "limit": limit["reached"],
            },
        )


def call_affinity(groups: CallGroups | None, service: str, group: str | None) -> str | None:
    """``CallGroups.affinity``. A group with no ``groups`` raises ``gpu.call.groups``, because a
    call of an unknown group would wait forever."""
    if groups is not None:
        return groups.affinity(service, group)
    if group is None:
        return None
    raise LaunchwrightError(
        NO_GROUPS,
        "a submit with a group needs groups: GpuCalls.groups() or call_groups_sync(...)",
        context={"group": group, "service": service},
    )


def call_groups_sync(
    session: Session | Connection,
    plan: FleetPlan,
    *,
    environment: str,
    state_table: str = "gpu_fleet_state",
    clock: Callable[[], datetime] = now_utc,
) -> CallGroups:
    """The ``CallGroups`` of ``environment``, read on the connection of ``session``."""
    table = gpu_tables(fleet_state=state_table).fleet_state
    query = sa.select(table).where(table.c.environment == environment)
    row = session.execute(query).mappings().first()
    view = read_view(None if row is None else FleetStateRow(**dict(row)))
    return CallGroups(plan, view, clock())


def host_affinity(host: HostRecord, pool: Pool | None) -> str:
    """The affinity that ``host`` claims beside the jobs with none. A host with no group in its
    row takes the group of its pool."""
    own = host.group or (DEFAULT_GROUP if pool is None else pool.group)
    return group_affinity(own)
