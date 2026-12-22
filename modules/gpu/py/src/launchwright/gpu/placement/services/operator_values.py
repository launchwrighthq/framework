"""What an operator command reads: the values in force, and the state of the fleet.

The control process writes the state of each pass. A command reads that row, because only the
control process sees the ``PassSource`` of the project. Without a fresh row, the command builds the
state from the file and the live settings.
"""

from __future__ import annotations

import json
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import datetime
from typing import TYPE_CHECKING, Any

from launchwright.kernel import LaunchwrightError

from ...services.errors import ENVIRONMENT_MISSING
from ...services.fleet_state import Json, fleet_state, read_view
from ...services.sql_store import SqlFleetStore
from .pass_report import host_views
from .passes import PassSource, apply_values, read_values
from .resolve import Resolved

if TYPE_CHECKING:
    from ...fleet.services.fleet import Fleet

DAILY = "gpu.limit.daily"


@dataclass(frozen=True)
class OperatorView:
    """``state`` has the shape of ``fixtures/state/state.json``. ``fresh`` is False when the
    command built it. ``reported`` is the time of the last pass, and ``pending`` holds the live
    changes that the last pass did not have."""

    state: Json
    fresh: bool
    reported: datetime | None = None
    pending: tuple[str, ...] = ()


async def put_in_force(fleet: Fleet, source: PassSource | None = None) -> None:
    """Give ``fleet`` the values that the control process uses. Without a ``source``, the daily
    limit of the file is the one of the last pass, which can come from a ``PassSource``."""
    if source is not None:
        apply_values(await read_values(source), fleet, fleet.budget)
        if isinstance(fleet.store, SqlFleetStore) and not fleet.environment and fleet.plan.pools:
            raise LaunchwrightError(
                ENVIRONMENT_MISSING,
                "the pass source gives a plan with pools, and the fleet has no environment name",
                context={"key": "gpu.fleet.environment"},
            )
    else:
        await _take_daily(fleet)
    await fleet.refresh()


async def _take_daily(fleet: Fleet) -> None:
    view = read_view(await fleet.store.read_state())
    if fleet.budget is None or view.stale(fleet.clock()):
        return
    for value in view.state["values"]:
        # A live value hides the one of the file, and the fleet reads the live value itself.
        if value["key"] == DAILY and value["source"] != "live":
            daily = value["value"]
            fleet.budget.caps = daily if isinstance(daily, Mapping) else {}


async def operator_view(fleet: Fleet, interval_seconds: float) -> OperatorView:
    """The state of the last pass, else one that is built from the values in force."""
    view = read_view(await fleet.store.read_state())
    if not view.stale(fleet.clock()):
        state = dict(view.state)
        return OperatorView(state, True, view.at, pending_changes(state, fleet.resolved))
    state = fleet_state(
        environment=fleet.environment,
        at=fleet.clock(),
        interval_seconds=interval_seconds,
        resolved=fleet.resolved,
        usage=await fleet.usage(),
        hosts=host_views(fleet, await fleet.planned_hosts()),
        pools={},
        unclaimed_rows=await unclaimed_rows(fleet),
        default_supplier=fleet.settings.default,
    )
    return OperatorView(state, False, view.at)


async def unclaimed_rows(fleet: Fleet) -> int:
    """The host rows of no environment. A fleet with no environment owns such rows."""
    return 0 if fleet.store.environment is None else len(await fleet.store.unclaimed())


def pending_changes(state: Json, resolved: Resolved) -> tuple[str, ...]:
    """The live values that are newer than ``state``, as ``key = value`` or ``key removed``."""
    now: dict[str, Any] = {
        value.key: json.loads(json.dumps(value.value))
        for value in resolved.values
        if value.own and value.source == "live"
    }
    last = {v["key"]: v["value"] for v in state["values"] if v["own"] and v["source"] == "live"}
    changed = [
        f"{key} = {json.dumps(value)}"
        for key, value in now.items()
        if key not in last or last[key] != value
    ]
    # The plan of a pass source can hold a name that the plan of this process does not know.
    gone = [f"{key} removed" for key in last if key not in now and key not in resolved.unused]
    return (*changed, *gone)
