"""The commit hook of the kernel ``EventBus`` for SQLAlchemy sessions and connections.

``launchwright.db`` adds it at import, so ``events.emit(..., conn=conn)`` delivers to the
in-process handlers after ``conn`` commits, and never after a rollback.
"""

from __future__ import annotations

import asyncio
from typing import Any

from launchwright.kernel import Deliver
from sqlalchemy import event
from sqlalchemy.engine import Connection, RootTransaction
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncSession
from sqlalchemy.orm import Session


def after_commit(conn: Any, deliver: Deliver) -> bool | None:
    """Keep ``deliver`` until ``conn`` commits. ``conn`` is an ``AsyncSession``, a ``Session``
    or an ``AsyncConnection``. False for any other type. None when ``conn`` holds no open
    transaction."""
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
    done = [False]

    def commit(_: Session) -> None:
        if not done[0]:
            done[0] = True
            deliver(None)

    def rollback(_: Session) -> None:
        done[0] = True

    event.listen(session, "after_commit", commit, once=True)
    event.listen(session, "after_rollback", rollback, once=True)
    return True


def _on_connection(conn: Connection | None, deliver: Deliver) -> bool | None:
    tx = conn.get_transaction() if conn is not None else None
    if conn is None or tx is None or not tx.is_active:
        return None
    done = [False]

    def commit(c: Connection) -> None:
        if not done[0] and c.get_transaction() is tx:
            done[0] = True
            deliver(_committed(c, tx))

    def rollback(c: Connection) -> None:
        if c.get_transaction() is tx:
            done[0] = True

    event.listen(conn, "commit", commit, once=True)
    event.listen(conn, "rollback", rollback, once=True)
    return True


async def _committed(conn: Connection, tx: RootTransaction) -> bool:
    """True after ``tx`` commits, False when its commit fails.

    The ``commit`` event of a SQLAlchemy ``Connection`` fires before the DBAPI commit, and no
    event fires after it. The transaction stays active until the commit ends, and stays the
    transaction of the connection only when the commit failed.
    """
    while tx.is_active:
        await asyncio.sleep(0)
    return conn.get_transaction() is not tx
