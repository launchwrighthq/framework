"""The commit hook of the kernel ``EventBus`` for SQLAlchemy sessions and connections.

``launchwright.db`` adds it at import, so ``events.emit(..., conn=conn)`` delivers to the
in-process handlers after ``conn`` commits, and never after a rollback. The queue writers use it
for the wake of a job. Each session or connection gets one pair of listeners, and the pending
deliveries live in its ``info``.
"""

from __future__ import annotations

from typing import Any

from launchwright.kernel import Deliver
from sqlalchemy import event
from sqlalchemy.engine import Connection, RootTransaction
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncSession
from sqlalchemy.orm import Session

_PENDING = "launchwright.db.after_commit"


def after_commit(conn: Any, deliver: Deliver) -> bool | None:
    """Keep ``deliver`` until ``conn`` commits. ``conn`` is an ``AsyncSession``, a ``Session``
    or an ``AsyncConnection`` on psycopg. False for any other type. None when ``conn`` holds no
    open transaction."""
    if isinstance(conn, AsyncSession):
        return _on_session(conn.sync_session, deliver)
    if isinstance(conn, Session):
        return _on_session(conn, deliver)
    if isinstance(conn, AsyncConnection):
        return _on_connection(conn.sync_connection, deliver)
    return False


def _on_session(session: Session, deliver: Deliver) -> bool | None:
    if not session.in_transaction():
        return None
    if not event.contains(session, "after_commit", _session_committed):
        event.listen(session, "after_commit", _session_committed)
        event.listen(session, "after_rollback", _session_rolled_back)
    session.info.setdefault(_PENDING, []).append(deliver)
    return True


def _session_committed(session: Session) -> None:
    for deliver in session.info.pop(_PENDING, []):
        deliver(None)


def _session_rolled_back(session: Session) -> None:
    session.info.pop(_PENDING, None)


def _on_connection(conn: Connection | None, deliver: Deliver) -> bool | None:
    tx = conn.get_transaction() if conn is not None else None
    if conn is None or tx is None or not tx.is_active:
        return None
    if _commit_lock(conn) is None:
        return False
    if not event.contains(conn, "commit", _connection_committed):
        event.listen(conn, "commit", _connection_committed)
        event.listen(conn, "rollback", _connection_rolled_back)
    conn.info.setdefault(_PENDING, []).append((tx, deliver))
    return True


def _commit_lock(conn: Connection) -> Any:
    """The ``asyncio.Lock`` that a psycopg ``AsyncConnection`` holds for the whole commit, or
    None for another driver."""
    lock = getattr(conn.connection.driver_connection, "lock", None)
    return lock if hasattr(lock, "__aenter__") else None


def _take(conn: Connection) -> list[Deliver]:
    """Remove and return the deliveries of the current transaction of ``conn``."""
    tx = conn.get_transaction()
    pending: list[tuple[RootTransaction, Deliver]] = conn.info.get(_PENDING, [])
    conn.info[_PENDING] = [(t, d) for t, d in pending if t is not tx]
    return [d for t, d in pending if t is tx]


def _connection_committed(conn: Connection) -> None:
    tx = conn.get_transaction()
    if tx is None:
        return
    lock = _commit_lock(conn)
    for deliver in _take(conn):
        deliver(_committed(conn, tx, lock))


def _connection_rolled_back(conn: Connection) -> None:
    _take(conn)


async def _committed(conn: Connection, tx: RootTransaction, lock: Any) -> bool:
    """True after ``tx`` commits, False when its commit fails.

    The ``commit`` event of a SQLAlchemy ``Connection`` fires before the DBAPI commit, and no
    event fires after it. The commit holds ``lock`` until it ends, so the wait takes the lock
    once and never polls. The transaction stays the transaction of the connection only when the
    commit failed.
    """
    if lock is not None:
        async with lock:
            pass
    return not tx.is_active and conn.get_transaction() is not tx
