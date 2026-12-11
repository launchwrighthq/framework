"""Run the statements of a writer builder in the caller's transaction.

A runner never commits and never rolls back. ``after_commit`` keeps a step, such as a RabbitMQ
wake, until the caller's session commits, and drops it on a rollback. The commit hook is the one
of ``launchwright.db``.
"""

from __future__ import annotations

import asyncio
import inspect
import logging
from collections.abc import Awaitable, Callable, Mapping, Sequence
from typing import Any, cast

import psycopg
import sqlalchemy as sa
from launchwright.db import after_commit as db_after_commit
from launchwright.kernel import LaunchwrightError
from sqlalchemy.dialects import postgresql
from sqlalchemy.engine import Connection
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncSession
from sqlalchemy.orm import Session
from sqlalchemy.sql.expression import ClauseElement, Executable

type Row = dict[str, Any]
type Step = Callable[[], Any]

_DIALECT = postgresql.psycopg.dialect()  # type: ignore[no-untyped-call]
_log = logging.getLogger("launchwright.queue")
_tasks: set[asyncio.Task[Any]] = set()


def _first(result: Any) -> Row | None:
    if not result.returns_rows:
        return None
    row = result.mappings().first()
    return None if row is None else dict(row)


def run_sync(session: Session | Connection, statements: Sequence[Executable]) -> Row | None:
    """Execute ``statements`` in order and return the first row of the last one."""
    row: Row | None = None
    for statement in statements:
        row = _first(session.execute(statement))
    return row


async def run_async(
    session: AsyncSession | AsyncConnection, statements: Sequence[Executable]
) -> Row | None:
    """``run_sync`` for an ``AsyncSession`` or an ``AsyncConnection``."""
    row: Row | None = None
    for statement in statements:
        row = _first(await session.execute(statement))
    return row


async def rows_psycopg(
    conn: psycopg.AsyncConnection[Any], statement: Executable
) -> list[Row]:
    """Execute one statement on a psycopg ``AsyncConnection`` and return its rows as dicts."""
    compiled = cast(ClauseElement, statement).compile(dialect=_DIALECT)
    cur = await conn.execute(compiled.string.encode(), compiled.params)
    if not cur.description:
        return []
    names = [c.name for c in cur.description]
    rows: list[Any] = await cur.fetchall()
    return [dict(r) if isinstance(r, Mapping) else dict(zip(names, r, strict=True)) for r in rows]


async def run_psycopg(
    conn: psycopg.AsyncConnection[Any], statements: Sequence[Executable]
) -> Row | None:
    """``run_sync`` on a psycopg ``AsyncConnection``."""
    row: Row | None = None
    for statement in statements:
        rows = await rows_psycopg(conn, statement)
        row = rows[0] if rows else None
    return row


def after_commit(session: Any, step: Step) -> bool:
    """Run ``step`` after the commit of ``session``: a ``Session``, an ``AsyncSession`` or an
    ``AsyncConnection``.

    A rollback drops the step. A sync ``Connection`` has no commit hook, so the call returns
    False and adds nothing; the claim poll then finds the row. A session with no open
    transaction has saved the rows already, so the step runs at once. A step that fails is
    logged and not raised, because the rows are saved already.
    """
    kept = db_after_commit(session, lambda committed: _deliver(step, committed))
    if kept is None:
        _deliver(step, None)
    return kept is not False


def _deliver(step: Step, committed: Awaitable[bool] | None) -> None:
    """Run ``step`` now, or after ``committed`` gives True for a connection whose commit the
    hook could not see end."""
    if committed is not None:
        _schedule(_after(committed, step))
        return
    try:
        outcome = step()
        if inspect.isawaitable(outcome):
            _schedule(outcome)
    except (LaunchwrightError, OSError, RuntimeError) as error:
        _log.warning("queue.after_commit.failed: %s", _describe(error))


async def _after(committed: Awaitable[bool], step: Step) -> None:
    if await committed:
        outcome = step()
        if inspect.isawaitable(outcome):
            await outcome


def _describe(error: BaseException) -> str:
    """The code and message of a ``LaunchwrightError``, else the repr of the error."""
    if isinstance(error, LaunchwrightError):
        return f"{error.code}: {error}"
    return repr(error)


def _schedule(outcome: Awaitable[Any]) -> None:
    """A task on the running loop. A thread with no running loop runs ``outcome`` to its end."""
    try:
        asyncio.get_running_loop()
    except RuntimeError:
        asyncio.run(_settled(outcome))
        return
    task = asyncio.ensure_future(outcome)
    _tasks.add(task)
    task.add_done_callback(_settle)


async def _settled(outcome: Awaitable[Any]) -> None:
    """Await ``outcome`` and log its error, as ``_settle`` does for a task."""
    try:
        await outcome
    except Exception as error:  # noqa: BLE001 - the rows are saved, so a failed step only logs
        _log.warning("queue.after_commit.failed: %s", _describe(error))


def _settle(task: asyncio.Task[Any]) -> None:
    _tasks.discard(task)
    error = None if task.cancelled() else task.exception()
    if error is not None:
        _log.warning("queue.after_commit.failed: %s", _describe(error))


def text(statement: str, **params: Any) -> Executable:
    """A text statement with its bound values."""
    return sa.text(statement).bindparams(**params)
