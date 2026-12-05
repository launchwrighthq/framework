"""The leader lock: one holder per name across every process on the database.

TS twin: ``services/leader.mts``. Both sides take the Postgres advisory lock
``pg_try_advisory_lock(LEADER_LOCK, hashtext(name))``, so a TS and a Python process exclude each
other.
"""

from __future__ import annotations

import logging
from collections.abc import Awaitable, Callable

import psycopg
from launchwright.db import lock_class
from launchwright.kernel import LaunchwrightError, libpq_url

#: The advisory lock class of the leader lock (``queue.leader``). The object key is
#: ``hashtext(name)``.
LEADER_LOCK = lock_class("queue.leader")

type ConnectOne = Callable[[], Awaitable[psycopg.AsyncConnection[tuple[object, ...]]]]

_log = logging.getLogger("launchwright.queue")


class LeaderLock:
    """A session advisory lock on one connection that the holder keeps until ``release``.

    The lock ends when that connection ends, so a crashed leader frees it. ``acquire`` checks the
    held connection on each call: a connection that died reads as a lost lock, and the call tries
    to take the lock again on a new connection. So a dead connection never keeps ``held`` true.
    """

    def __init__(self, name: str, url: str, *, connect: ConnectOne | None = None) -> None:
        if not name:
            raise LaunchwrightError("queue.leader.name", "A leader lock needs a name.")
        self.name = name
        self._url = url
        self._connect = connect
        self._conn: psycopg.AsyncConnection[tuple[object, ...]] | None = None

    @property
    def held(self) -> bool:
        """True while this holder has the lock, as of the last ``acquire``."""
        return self._conn is not None

    async def _open(self) -> psycopg.AsyncConnection[tuple[object, ...]]:
        if self._connect is not None:
            return await self._connect()
        return await psycopg.AsyncConnection.connect(libpq_url(self._url), autocommit=True)

    async def acquire(self) -> bool:
        """Take the lock when it is free, or confirm that this holder still has it."""
        if self._conn is not None:
            try:
                await self._conn.execute("SELECT 1")
                return True
            except psycopg.Error as error:
                _log.warning(
                    "queue.leader.lost", extra={"lock": self.name, "error": type(error).__name__}
                )
                await self._drop()
        try:
            conn = await self._open()
        except psycopg.Error as error:
            raise LaunchwrightError(
                "queue.leader.acquire",
                f'Cannot take leader lock "{self.name}".',
                context={"name": self.name},
            ) from error
        try:
            cur = await conn.execute(
                "SELECT pg_try_advisory_lock(%s::int4, hashtext(%s))", (LEADER_LOCK, self.name)
            )
            row = await cur.fetchone()
        except psycopg.Error as error:
            await conn.close()
            raise LaunchwrightError(
                "queue.leader.acquire",
                f'Cannot take leader lock "{self.name}".',
                context={"name": self.name},
            ) from error
        if row is None or row[0] is not True:
            await conn.close()
            return False
        self._conn = conn
        return True

    async def _drop(self) -> None:
        conn, self._conn = self._conn, None
        if conn is not None and not conn.closed:
            await conn.close()

    async def release(self) -> None:
        """Give the lock back. A call without the lock does nothing. Closing the connection frees
        the lock even when the unlock fails."""
        conn, self._conn = self._conn, None
        if conn is None:
            return
        try:
            await conn.execute(
                "SELECT pg_advisory_unlock(%s::int4, hashtext(%s))", (LEADER_LOCK, self.name)
            )
        except psycopg.Error as error:
            raise LaunchwrightError(
                "queue.leader.release",
                f'Cannot release leader lock "{self.name}". The connection is closed, so the '
                "lock is free.",
                context={"name": self.name},
            ) from error
        finally:
            await conn.close()
