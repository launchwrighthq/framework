"""The session factory of the ``sync_db`` fixture."""

from __future__ import annotations

import sqlalchemy as sa
from sqlalchemy import orm


class SyncSessions:
    """Each call gives a new ``session_class`` session on ``conn``, in a savepoint of its outer
    transaction, with ``expire_on_commit=False``. ``close`` closes every session it gave."""

    def __init__(self, conn: sa.Connection, session_class: type[orm.Session]) -> None:
        self._conn = conn
        self._session_class = session_class
        self._opened: list[orm.Session] = []

    def __call__(self) -> orm.Session:
        session = self._session_class(
            bind=self._conn, join_transaction_mode="create_savepoint", expire_on_commit=False
        )
        self._opened.append(session)
        return session

    def close(self) -> None:
        for session in self._opened:
            session.close()
        self._opened.clear()
