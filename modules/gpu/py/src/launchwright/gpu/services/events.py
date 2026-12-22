"""The events of ``gpu``.

The fleet stores emit each host event through the kernel ``EventBus`` after the change of a host
row commits. A change in the caller's ``conn`` emits in that transaction. The control process emits
the limit events. The payload keys are camelCase, as in the TS events of the other modules.
``contracts/events/gpu.json`` lists them.
"""

from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Any, Literal

import launchwright.db  # noqa: F401  # adds the commit hook of emit(..., conn=...)
from launchwright.kernel import EventBus, EventDef, define_event

if TYPE_CHECKING:
    from ..budget.services.limits import LimitSet, Reached, Usage
    from .store import FleetStore, HostRecord

HOST_ADDED: EventDef[dict[str, Any]] = define_event("gpu.host_added")
"""Payload ``{hostId, label, pool, shape, provider, state}``."""
HOST_STATE_CHANGED: EventDef[dict[str, Any]] = define_event("gpu.host_state_changed")
"""Payload ``{hostId, pool, provider, previous, state, releaseReason}``."""
LIMIT_WARNING: EventDef[dict[str, Any]] = define_event("gpu.limit_warning")
"""Payload ``{environment, level, name, currency, spent, limit, day}``. Amounts in minor units."""
LIMIT_REACHED: EventDef[dict[str, Any]] = define_event("gpu.limit_reached")
"""The payload of ``LIMIT_WARNING``."""


async def host_added(events: EventBus | None, host: HostRecord, *, conn: Any = None) -> None:
    if events is None:
        return
    payload = {
        "hostId": host.id,
        "label": host.label,
        "pool": host.pool,
        "shape": host.shape,
        "provider": host.provider,
        "state": host.state,
    }
    await events.emit(HOST_ADDED, payload, conn=conn)


async def host_changed(
    events: EventBus | None, previous: str, host: HostRecord, *, conn: Any = None
) -> None:
    """Emit ``HOST_STATE_CHANGED`` when ``host`` left state ``previous``. Any other change of the
    row, such as a beat, emits nothing."""
    if events is None or previous == host.state:
        return
    payload = {
        "hostId": host.id,
        "pool": host.pool,
        "provider": host.provider,
        "previous": previous,
        "state": host.state,
        "releaseReason": host.release_reason,
    }
    await events.emit(HOST_STATE_CHANGED, payload, conn=conn)


async def emit_limits(
    events: EventBus | None, store: FleetStore, limits: LimitSet, usage: Usage, now: datetime
) -> None:
    """Emit one warning and one reached event per limit and UTC day, from whichever process marks
    the limit in the store first. With no bus nothing is marked, so another process still emits."""
    # The store imports this module, and the limits import the store.
    from ..budget.services.limits import reached, warnings
    from .store import day_start

    if events is None:
        return
    day = f"{day_start(now):%Y-%m-%d}"
    daily = [hit for hit in reached(limits, usage) if hit.kind == "daily"]
    kinds: tuple[
        tuple[Literal["warning", "reached"], EventDef[dict[str, Any]], list[Reached]], ...
    ] = (("warning", LIMIT_WARNING, warnings(limits, usage)), ("reached", LIMIT_REACHED, daily))
    for kind, event, hits in kinds:
        for hit in hits:
            if not await store.mark_limit(day, hit.level, hit.name, kind, now):
                continue
            payload = {
                "environment": usage.name,
                "level": hit.level,
                "name": hit.name,
                "currency": hit.currency,
                "spent": hit.spent,
                "limit": hit.limit,
                "day": day,
            }
            await events.emit(event, payload)
