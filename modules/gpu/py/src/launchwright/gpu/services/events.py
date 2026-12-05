"""The events of ``gpu``. The fleet stores emit each one through the kernel ``EventBus`` after the
change of a host row commits. A change in the caller's ``conn`` emits in that transaction. The
payload keys are camelCase, as in the TS events of the other modules. ``contracts/events/gpu.json``
lists them."""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

import launchwright.db  # noqa: F401  # adds the commit hook of emit(..., conn=...)
from launchwright.kernel import EventBus, EventDef, define_event

if TYPE_CHECKING:
    from .store import HostRecord

HOST_ADDED: EventDef[dict[str, Any]] = define_event("gpu.host_added")
"""Payload ``{hostId, label, pool, shape, provider, state}``."""
HOST_STATE_CHANGED: EventDef[dict[str, Any]] = define_event("gpu.host_state_changed")
"""Payload ``{hostId, pool, provider, previous, state, releaseReason}``."""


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
