"""The enqueue writer: a statement builder and a sync and an async runner.

The runners add a job row in the caller's transaction, so the job commits with the caller's
change. A due job sends its wake message after the commit, through ``wake``.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from datetime import datetime
from typing import Any

import psycopg
from launchwright.db import current_tenant, lock_class
from launchwright.kernel import BaseDriver, Driver, LaunchwrightError, trace_carrier
from sqlalchemy.engine import Connection
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncSession
from sqlalchemy.orm import Session
from sqlalchemy.sql.expression import Executable

from ..drivers.queue.contract import (
    DEAD_LETTER,
    DEDUPE,
    DELAY,
    NOTIFY,
    PRIORITY,
    QUEUE_SPEC_VERSION,
    WAIT,
    JobTable,
    Wake,
    WakeHook,
    check_affinity,
    check_enqueue,
    check_job_id,
    job_dedupe_key,
)
from .runner import Row, after_commit, run_async, run_psycopg, run_sync, text

DEDUPE_LOCK = lock_class("queue.dedupe")
"""The advisory lock class ``queue.dedupe`` of the ``db`` lock registry, the same as in TS."""

_ROWS = BaseDriver(
    "postgres", QUEUE_SPEC_VERSION, [DELAY, PRIORITY, DEAD_LETTER, DEDUPE, WAIT, NOTIFY]
)


@dataclass(frozen=True)
class Enqueued:
    """The job of one enqueue. ``inserted`` is False when a live job held the dedupe key, or
    a job of the kind held the caller job id."""

    id: str
    generation: int
    due: bool
    inserted: bool


def build_enqueue(
    kind: str,
    payload: dict[str, Any],
    *,
    tenant_id: str | None = None,
    run_at: datetime | None = None,
    priority: int = 0,
    dedupe_key: str | None = None,
    max_attempts: int = 5,
    table: str = "queue_jobs",
    id: str | None = None,
    affinity: str | None = None,
    notify: str | None = None,
    trace: dict[str, str] | None = None,
) -> list[Executable]:
    """The statements that add one job. The last one returns ``id``, ``generation``, ``due``
    and ``inserted``. With a dedupe key, a live job of the kind and tenant with that key is
    returned and nothing is added. ``id`` is a caller job id (a UUID): a job of the kind with
    that id is returned and nothing is added. ``affinity`` limits the claim to a worker of
    that affinity. ``notify`` is the wait event that the end of the job resumes. ``trace`` is
    the trace that the worker continues, by default the current trace (``trace_carrier``). A
    None ``tenant_id`` takes the ambient tenant of ``launchwright.db``. No I/O."""
    check_enqueue(
        _ROWS,
        kind,
        payload,
        run_at=run_at,
        priority=priority,
        dedupe_key=dedupe_key,
        max_attempts=max_attempts,
        now=None,
        notify=notify,
    )
    tenant = current_tenant() if tenant_id is None else tenant_id
    stored_key = None if dedupe_key is None else job_dedupe_key(tenant, dedupe_key)
    insert = text(
        f'WITH ins AS (INSERT INTO "{table}" (id, kind, payload, tenant_id, priority, run_at,'
        " max_attempts, dedupe_key, affinity, notify, trace) VALUES (CAST(:id AS uuid), :kind,"
        " CAST(:payload AS jsonb), CAST(:tenant_id AS uuid), :priority,"
        " coalesce(CAST(:run_at AS timestamptz), now()), :max_attempts, :dedupe_key, :affinity,"
        " :notify, CAST(:trace AS jsonb))"
        " ON CONFLICT DO NOTHING RETURNING id, generation, run_at <= now() AS due)"
        " SELECT id, generation, due, true AS inserted FROM ins"
        f' UNION ALL (SELECT id, generation, false, false FROM "{table}"'
        " WHERE kind = :kind AND NOT EXISTS (SELECT 1 FROM ins)"
        " AND (id = CAST(:id AS uuid) OR (dedupe_key = :dedupe_key"
        " AND state IN ('queued', 'running', 'failed', 'waiting', 'paused')))"
        " ORDER BY (id = CAST(:id AS uuid)) DESC LIMIT 1)",
        id=check_job_id(id),
        affinity=check_affinity(affinity),
        notify=notify,
        trace=trace_json(trace),
        kind=kind,
        payload=json.dumps(payload),
        tenant_id=tenant,
        priority=priority,
        run_at=run_at,
        max_attempts=max_attempts,
        dedupe_key=stored_key,
    )
    if stored_key is None:
        return [insert]
    lock = text(
        "SELECT pg_advisory_xact_lock(:lock, hashtext(:key))",
        lock=DEDUPE_LOCK,
        key=f"{kind}:{stored_key}",
    )
    return [lock, insert]


def trace_json(trace: dict[str, str] | None = None) -> str | None:
    """The ``trace`` column value as JSON text: ``trace``, else the current trace, else None."""
    found = trace if trace is not None else trace_carrier()
    return None if found is None else json.dumps(found)


def enqueued(row: Row | None) -> Enqueued:
    """The ``Enqueued`` of the last row of ``build_enqueue``."""
    if row is None:
        raise LaunchwrightError(
            "queue.enqueue.row",
            "the enqueue statement returned no row: the caller job id belongs to a job of"
            " another kind",
        )
    return Enqueued(str(row["id"]), int(row["generation"]), bool(row["due"]), row["inserted"])


def _rows_options(driver: Driver | None, options: dict[str, Any]) -> dict[str, Any]:
    """``options`` with the job table of ``driver`` as ``table`` when the caller names none.
    Raise ``queue.capability`` (``transactional``) for a driver without job rows, such as
    ``fake``: a row in the caller's transaction would reach no worker of it."""
    if driver is None:
        return options
    job_table = getattr(driver, "job_table", None)
    found = job_table() if callable(job_table) else None
    if not isinstance(found, JobTable):
        raise LaunchwrightError(
            "queue.capability",
            f"queue driver '{driver.name}' lacks the capability 'transactional': it keeps no"
            " job rows, so it cannot enqueue in the caller's transaction",
            context={"driver": driver.name, "capability": "transactional"},
        )
    return {"table": found.table, **options}


async def enqueue_psycopg(
    conn: psycopg.AsyncConnection[Any],
    kind: str,
    payload: dict[str, Any],
    *,
    driver: Driver,
    **options: Any,
) -> Enqueued:
    """Add one job in the open transaction of a psycopg ``AsyncConnection``, in the job table of
    ``driver``. It sends no wake: the row is not visible before the commit, so the claim poll
    finds it. A driver without job rows raises ``queue.capability``."""
    statements = build_enqueue(kind, payload, **_rows_options(driver, options))
    return enqueued(await run_psycopg(conn, statements))


def _wake_after_commit(
    session: Any, kind: str, payload: dict[str, Any], job: Enqueued, wake: WakeHook | None
) -> None:
    if wake is not None and job.inserted and job.due:
        message = Wake(kind, job.id, job.generation, payload)
        after_commit(session, lambda: wake(message))


def enqueue_sync(
    session: Session | Connection,
    kind: str,
    payload: dict[str, Any],
    *,
    wake: WakeHook | None = None,
    driver: Driver | None = None,
    **options: Any,
) -> str:
    """Add a job in the open transaction of ``session`` and return its id. ``options`` are the
    keyword arguments of ``build_enqueue``. ``wake`` runs after the commit of a ``Session``.
    With ``driver``, the job goes to the job table of the driver, and a driver without job
    rows, such as ``fake``, fails with ``queue.capability``."""
    options = _rows_options(driver, options)
    job = enqueued(run_sync(session, build_enqueue(kind, payload, **options)))
    _wake_after_commit(session, kind, payload, job, wake)
    return job.id


async def enqueue(
    session: AsyncSession | AsyncConnection,
    kind: str,
    payload: dict[str, Any],
    *,
    wake: WakeHook | None = None,
    driver: Driver | None = None,
    **options: Any,
) -> str:
    """``enqueue_sync`` for an ``AsyncSession`` or an ``AsyncConnection``."""
    options = _rows_options(driver, options)
    job = enqueued(await run_async(session, build_enqueue(kind, payload, **options)))
    _wake_after_commit(session, kind, payload, job, wake)
    return job.id
