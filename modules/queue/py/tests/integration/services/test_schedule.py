"""The scheduler on the worker database of lw test."""

import uuid
from collections.abc import AsyncIterator, Iterator
from datetime import UTC, datetime, timedelta
from typing import Any, ClassVar, Self

import psycopg
import pytest
from launchwright.queue import LeaderLock, Scheduler, slot_key
from launchwright.queue.testing import schedules_table_sql
from psycopg import sql
from psycopg.rows import DictRow, dict_row

T0 = datetime(2026, 11, 13, 10, 7, tzinfo=UTC)


@pytest.fixture
def table(db_url: str) -> Iterator[str]:
    name = f"lwq_sched_{uuid.uuid4().hex[:10]}"
    with psycopg.connect(db_url, autocommit=True) as conn:
        for statement in schedules_table_sql(name):
            conn.execute(statement.encode())
    yield name
    with psycopg.connect(db_url, autocommit=True) as conn:
        conn.execute(f'DROP TABLE IF EXISTS "{name}"'.encode())


@pytest.fixture
async def schedulers() -> AsyncIterator[list[Scheduler]]:
    made: list[Scheduler] = []
    yield made
    for s in made:
        await s.stop()


def make(db_url: str, table: str, sent: list[tuple[str, str]], lock_name: str) -> Scheduler:
    async def dispatch(kind: str, dedupe_key: str) -> str:
        sent.append((kind, dedupe_key))
        return dedupe_key

    lock = LeaderLock(lock_name, db_url)
    s = Scheduler(db_url, dispatch, table=table, lock=lock)
    s.add("cleanup", "*/15 * * * *", "py.cleanup")
    return s


async def test_dispatches_each_due_slot_once_from_the_leader(
    db_url: str, table: str, schedulers: list[Scheduler]
) -> None:
    lock_name = f"py.sched.{uuid.uuid4().hex[:8]}"
    sent: list[tuple[str, str]] = []
    leader, other = make(db_url, table, sent, lock_name), make(db_url, table, sent, lock_name)
    schedulers += [leader, other]
    assert await leader.tick(T0) == 0
    assert await other.tick(T0 + timedelta(minutes=10)) == 0
    slot = datetime(2026, 11, 13, 10, 15, tzinfo=UTC)
    assert await leader.tick(T0 + timedelta(minutes=10)) == 1
    assert await leader.tick(T0 + timedelta(minutes=11)) == 0
    assert sent == [("py.cleanup", slot_key("cleanup", slot))]
    assert (leader.leading, other.leading) == (True, False)


async def test_runs_a_missed_slot_once_and_moves_to_the_next_due_time(
    db_url: str, table: str, schedulers: list[Scheduler]
) -> None:
    sent: list[tuple[str, str]] = []
    s = make(db_url, table, sent, f"py.sched.{uuid.uuid4().hex[:8]}")
    schedulers.append(s)
    await s.tick(T0)
    assert await s.tick(T0 + timedelta(hours=2)) == 1
    assert await s.tick(T0 + timedelta(hours=2, minutes=1)) == 0
    assert await s.tick(T0 + timedelta(hours=2, minutes=9)) == 1
    assert [key for _, key in sent] == [
        slot_key("cleanup", datetime(2026, 11, 13, 10, 15, tzinfo=UTC)),
        slot_key("cleanup", datetime(2026, 11, 13, 12, 15, tzinfo=UTC)),
    ]


class CountingCursor(psycopg.AsyncCursor[DictRow]):
    """A cursor that keeps the text of each statement that it runs."""

    statements: ClassVar[list[str]] = []

    async def execute(self, query: Any, params: Any = None, **kwargs: Any) -> Self:
        text = query.as_string(self.connection) if isinstance(query, sql.Composable) else str(query)
        CountingCursor.statements.append(text)
        return await super().execute(query, params, **kwargs)


async def test_reads_five_schedules_with_one_select_per_tick(
    db_url: str, table: str, schedulers: list[Scheduler]
) -> None:
    async def connect() -> psycopg.AsyncConnection[DictRow]:
        conn = await psycopg.AsyncConnection.connect(db_url, autocommit=True, row_factory=dict_row)
        conn.cursor_factory = CountingCursor
        return conn

    async def dispatch(kind: str, dedupe_key: str) -> str:
        return dedupe_key

    lock = LeaderLock(f"py.sched.{uuid.uuid4().hex[:8]}", db_url)
    s = Scheduler(db_url, dispatch, table=table, lock=lock, connect=connect)
    schedulers.append(s)
    for name in "abcde":
        s.add(f"five.{name}", "*/15 * * * *", f"py.five.{name}")
    CountingCursor.statements.clear()
    assert await s.tick(T0) == 0
    assert await s.tick(T0 + timedelta(minutes=10)) == 5
    selects = [t for t in CountingCursor.statements if t.lstrip().upper().startswith("SELECT")]
    assert len(selects) == 2
