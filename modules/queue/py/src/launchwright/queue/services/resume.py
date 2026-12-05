"""The resume writer: a statement builder and a sync and an async runner.

A resume moves each job that waits for an event to ``queued``. With no waiting job, it records the
event in the inbound table, so a ``suspend`` that comes later finds it.
"""

from __future__ import annotations

from functools import partial
from typing import Any

from launchwright.kernel import LaunchwrightError
from sqlalchemy.engine import Connection
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncSession
from sqlalchemy.orm import Session
from sqlalchemy.sql.expression import Executable

from ..drivers.queue.contract import Wake, WakeHook, check_event
from .runner import after_commit, text

RESUME_SOURCE = "queue.resume"
"""The ``source`` of an inbound row that records a resume event with no waiting job."""


def event_lock(table: str, event: str) -> str:
    """The advisory lock key that serializes ``suspend`` and ``resume`` of one event."""
    return f"{RESUME_SOURCE}:{table}:{event}"


def build_resume(
    event: str,
    *,
    table: str = "queue_jobs",
    inbound_table: str = "queue_inbound",
    priority: int | None = None,
) -> list[Executable]:
    """The statements of one resume. The last one returns ``id``, ``kind``, ``generation`` and
    ``payload`` of each job that it woke. ``priority`` sets the priority of each woken job, so a
    resumed job can run before new work. A paused job that waits for the event keeps its pause,
    and its unpause then queues it, as in TS ``resumeEvent``. No I/O."""
    check_event(event)
    if priority is not None and not -32768 <= priority <= 32767:
        raise LaunchwrightError(
            "queue.resume.priority",
            f"priority {priority!r} is not an integer from -32768 to 32767",
            context={"event": event},
        )
    lock = text(
        "SELECT pg_advisory_xact_lock(hashtextextended(:lock, 0))", lock=event_lock(table, event)
    )
    wake = text(
        f'WITH woken AS (UPDATE "{table}" SET state = \'queued\', run_at = now(),'
        " lease_owner = NULL, lease_until = NULL, generation = generation + 1, updated_at = now(),"
        " priority = coalesce(CAST(:priority AS smallint), priority)"
        " WHERE state = 'waiting' AND lease_owner = :event"
        " RETURNING id, kind, generation, payload),"
        f' held AS (UPDATE "{table}" SET paused_from = \'queued\', lease_owner = NULL,'
        " lease_until = NULL, updated_at = now(),"
        " priority = coalesce(CAST(:priority AS smallint), priority)"
        " WHERE state = 'paused' AND paused_from = 'waiting' AND lease_owner = :event"
        " RETURNING id),"
        f' kept AS (INSERT INTO "{inbound_table}" (source, external_id)'
        " SELECT :source, :event WHERE NOT EXISTS (SELECT 1 FROM woken)"
        " AND NOT EXISTS (SELECT 1 FROM held)"
        " ON CONFLICT (source, external_id) DO UPDATE SET received_at = now() RETURNING 1)"
        " SELECT id, kind, generation, payload FROM woken",
        event=event,
        source=RESUME_SOURCE,
        priority=priority,
    )
    return [lock, wake]


def _woken(rows: list[dict[str, Any]], session: Any, wake: WakeHook | None) -> int:
    if wake is not None:
        for row in rows:
            message = Wake(row["kind"], str(row["id"]), int(row["generation"]), row["payload"])
            after_commit(session, partial(wake, message))
    return len(rows)


def resume_sync(
    session: Session | Connection, event: str, *, wake: WakeHook | None = None, **options: Any
) -> int:
    """Resume the jobs that wait for ``event`` in the open transaction of ``session``. Return
    their count. ``options`` are ``table``, ``inbound_table`` and ``priority`` of
    ``build_resume``."""
    lock, statement = build_resume(event, **options)
    session.execute(lock)
    rows = [dict(r) for r in session.execute(statement).mappings()]
    return _woken(rows, session, wake)


async def resume(
    session: AsyncSession | AsyncConnection,
    event: str,
    *,
    wake: WakeHook | None = None,
    **options: Any,
) -> int:
    """``resume_sync`` for an ``AsyncSession`` or an ``AsyncConnection``."""
    lock, statement = build_resume(event, **options)
    await session.execute(lock)
    rows = [dict(r) for r in (await session.execute(statement)).mappings()]
    return _woken(rows, session, wake)

