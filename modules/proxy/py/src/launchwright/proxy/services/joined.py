"""The engine face of a caller's connection, so a store runs its queries in the caller's
transaction."""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine


class Joined:
    """``connect()`` gives the connection of the caller. ``begin()`` opens a savepoint on it, so a
    failed write, such as a lost race, rolls back only its own statements."""

    def __init__(self, conn: AsyncConnection) -> None:
        self._conn = conn

    @asynccontextmanager
    async def connect(self) -> AsyncIterator[AsyncConnection]:
        yield self._conn

    @asynccontextmanager
    async def begin(self) -> AsyncIterator[AsyncConnection]:
        async with self._conn.begin_nested():
            yield self._conn


type Executor = AsyncEngine | Joined
"""What a store runs its queries on: its own engine, or the connection of a caller."""
