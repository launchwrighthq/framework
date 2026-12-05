"""The events of ``proxy``. ``ProxyPool`` emits each one through the kernel ``EventBus`` after the
change commits. The TS pool emits the same names with the same payload keys, so the keys are
camelCase. ``contracts/events/proxy.json`` lists them."""

from __future__ import annotations

from typing import Any, Protocol

import launchwright.db  # noqa: F401  # adds the commit hook of emit(..., conn=...)
from launchwright.kernel import EventBus, EventDef, define_event
from launchwright.proxy.services.assignment_store import BanResult

ASSIGNMENT_CREATED: EventDef[dict[str, Any]] = define_event("proxy.assignment_created")
"""Payload ``{assignmentId, holder, task, exitId, reason}``, the reason None."""
ASSIGNMENT_RELEASED: EventDef[dict[str, Any]] = define_event("proxy.assignment_released")
"""Payload ``{assignmentId, holder, task, exitId, reason}``: the release reason of the row."""
EXIT_BANNED: EventDef[dict[str, Any]] = define_event("proxy.exit_banned")
"""Payload ``{exitId, task, subject, released}``. ``subject`` is None for a whole-task ban."""
FAULT_REPORTED: EventDef[dict[str, Any]] = define_event("proxy.fault_reported")
"""Payload ``{assignmentId, task, profile, exitId, scope}``: a SESSION or a PROVIDER report."""


class AssignmentLike(Protocol):
    @property
    def id(self) -> int: ...

    @property
    def holder(self) -> str: ...

    @property
    def task(self) -> str: ...

    @property
    def exit_id(self) -> str: ...


def _changed(row: AssignmentLike, reason: str | None) -> dict[str, Any]:
    return {
        "assignmentId": row.id,
        "holder": row.holder,
        "task": row.task,
        "exitId": row.exit_id,
        "reason": reason,
    }


class ProxyEvents:
    """Emits the events of this file on ``bus``. Without a bus, each call does nothing. With
    ``conn``, each event joins the transaction of that connection."""

    def __init__(self, bus: EventBus | None, conn: Any = None) -> None:
        self._bus = bus
        self._conn = conn

    def on(self, conn: Any) -> ProxyEvents:
        """These events in the transaction of ``conn``, or themselves without one."""
        return self if conn is None else ProxyEvents(self._bus, conn)

    async def _emit(self, event: EventDef[dict[str, Any]], payload: dict[str, Any]) -> None:
        if self._bus is not None:
            await self._bus.emit(event, payload, conn=self._conn)

    async def created(self, row: AssignmentLike) -> None:
        await self._emit(ASSIGNMENT_CREATED, _changed(row, None))

    async def released(self, row: AssignmentLike, reason: str) -> None:
        await self._emit(ASSIGNMENT_RELEASED, _changed(row, reason))

    async def banned(self, exit_id: str, task: str, subject: str | None, ban: BanResult) -> None:
        """``EXIT_BANNED`` for a new ban, then ``ASSIGNMENT_RELEASED`` per released row."""
        if ban.banned:
            n = len(ban.released)
            payload = {"exitId": exit_id, "task": task, "subject": subject, "released": n}
            await self._emit(EXIT_BANNED, payload)
        for row in ban.released:
            await self.released(row, "banned")

    async def fault(self, row: AssignmentLike, profile: str, scope: str) -> None:
        payload = {
            "assignmentId": row.id,
            "task": row.task,
            "profile": profile,
            "exitId": row.exit_id,
            "scope": scope,
        }
        await self._emit(FAULT_REPORTED, payload)
