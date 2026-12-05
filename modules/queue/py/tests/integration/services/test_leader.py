"""The leader lock on the worker database of lw test."""

import uuid
from collections.abc import AsyncIterator

import psycopg
import pytest
from launchwright.queue import LeaderLock


@pytest.fixture
async def locks() -> AsyncIterator[list[LeaderLock]]:
    """The locks of a test. Each one is released after the test."""
    made: list[LeaderLock] = []
    yield made
    for lock in made:
        await lock.release()


async def test_lets_one_holder_take_a_name_at_a_time(db_url: str, locks: list[LeaderLock]) -> None:
    name = f"py.leader.{uuid.uuid4().hex[:8]}"
    first, second = LeaderLock(name, db_url), LeaderLock(name, db_url)
    locks += [first, second]
    assert await first.acquire() is True
    assert await first.acquire() is True
    assert await second.acquire() is False
    await first.release()
    assert await second.acquire() is True
    assert first.held is False


async def test_takes_the_lock_again_after_its_connection_dies(
    db_url: str, locks: list[LeaderLock]
) -> None:
    name = f"py.leader.{uuid.uuid4().hex[:8]}"
    opened: list[psycopg.AsyncConnection[tuple[object, ...]]] = []

    async def connect() -> psycopg.AsyncConnection[tuple[object, ...]]:
        conn = await psycopg.AsyncConnection.connect(db_url, autocommit=True)
        opened.append(conn)
        return conn

    lock = LeaderLock(name, db_url, connect=connect)
    locks.append(lock)
    assert await lock.acquire() is True
    await opened[0].close()
    assert await lock.acquire() is True
    assert len(opened) == 2
    assert lock.held is True
