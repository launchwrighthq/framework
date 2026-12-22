"""The scheduler on the worker database of lw test."""

import asyncio
import uuid
from collections.abc import AsyncIterator, Iterator
from datetime import UTC, datetime, timedelta
from typing import Any, ClassVar, Self

import psycopg
import pytest
from launchwright.db import as_tenant
from launchwright.kernel import LaunchwrightError
from launchwright.queue import (
    LeaderLock,
    QueueManager,
    Scheduler,
    job_dedupe_key,
    scheduler_lock_name,
    slot_key,
)
from launchwright.queue.testing import schedules_table_sql
from psycopg import sql
from psycopg.rows import DictRow, dict_row

from ...support.queue_tables import QueueTables, queue_tables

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
        raise AssertionError("the scheduler with dispatch_in never calls dispatch")

    async def dispatch_in(
        kind: str, dedupe_key: str, conn: psycopg.AsyncConnection[DictRow]
    ) -> str:
        sent.append((kind, dedupe_key))
        return dedupe_key

    lock = LeaderLock(lock_name, db_url)
    s = Scheduler(db_url, dispatch, table=table, lock=lock, dispatch_in=dispatch_in)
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


async def test_schedulers_of_two_apps_lead_at_once_and_dispatch_a_shared_slot_once(
    db_url: str, table: str, schedulers: list[Scheduler]
) -> None:
    tag = uuid.uuid4().hex[:8]
    sent: list[tuple[str, str]] = []
    api = make(db_url, table, sent, scheduler_lock_name(f"api{tag}"))
    workers = make(db_url, table, sent, scheduler_lock_name(f"workers{tag}"))
    schedulers += [api, workers]
    assert api.lock.name == f"queue.scheduler.api{tag}"
    assert scheduler_lock_name() == "queue.scheduler"
    assert await api.tick(T0) == 0
    due = T0 + timedelta(minutes=10)
    counts = await asyncio.gather(api.tick(due), workers.tick(due))
    assert (api.leading, workers.leading) == (True, True)
    assert sorted(counts) == [0, 1]
    assert sent == [("py.cleanup", slot_key("cleanup", datetime(2026, 11, 13, 10, 15, tzinfo=UTC)))]


async def test_leaves_the_slot_due_when_its_dispatch_fails(
    db_url: str, table: str, schedulers: list[Scheduler]
) -> None:
    sent: list[str] = []
    down = True

    async def dispatch(kind: str, dedupe_key: str) -> str:
        if down:
            raise LaunchwrightError("test.queue.down", "The queue is down.")
        sent.append(dedupe_key)
        return dedupe_key

    s = Scheduler(db_url, dispatch, table=table, app=f"flaky{uuid.uuid4().hex[:8]}")
    s.add("cleanup", "*/15 * * * *", "py.cleanup")
    schedulers.append(s)
    await s.tick(T0)
    with pytest.raises(LaunchwrightError) as failed:
        await s.tick(T0 + timedelta(minutes=10))
    assert failed.value.code == "test.queue.down"
    slot = datetime(2026, 11, 13, 10, 15, tzinfo=UTC)
    with psycopg.connect(db_url, autocommit=True, row_factory=dict_row) as conn:
        row = conn.execute(
            sql.SQL("SELECT next_run_at, last_run_at FROM {}").format(sql.Identifier(table))
        ).fetchone()
    assert row == {"next_run_at": slot, "last_run_at": None}
    down = False
    assert await s.tick(T0 + timedelta(minutes=11)) == 1
    assert sent == [slot_key("cleanup", slot)]


def slot_row(db_url: str, table: str) -> dict[str, Any] | None:
    with psycopg.connect(db_url, autocommit=True, row_factory=dict_row) as conn:
        return conn.execute(
            sql.SQL("SELECT next_run_at, last_run_at FROM {}").format(sql.Identifier(table))
        ).fetchone()


@pytest.fixture
def tables(db_url: str) -> Iterator[QueueTables]:
    with queue_tables(db_url) as found:
        yield found


async def test_claims_the_slot_and_enqueues_its_job_in_one_transaction(
    db_url: str, table: str, tables: QueueTables, schedulers: list[Scheduler]
) -> None:
    manager = QueueManager({"default": "postgres", "drivers": {"postgres": tables.config}})
    down = True

    async def dispatch(kind: str, dedupe_key: str) -> str:
        raise AssertionError("the scheduler with dispatch_in never calls dispatch")

    async def dispatch_in(
        kind: str, dedupe_key: str, conn: psycopg.AsyncConnection[DictRow]
    ) -> str:
        job_id = await manager.dispatch(kind, {}, dedupe_key=dedupe_key, conn=conn)
        if down:
            raise LaunchwrightError("test.queue.down", "The process ends after the insert.")
        return job_id

    lock = LeaderLock(f"py.sched.{uuid.uuid4().hex[:8]}", db_url)
    s = Scheduler(db_url, dispatch, table=table, lock=lock, dispatch_in=dispatch_in)
    s.add("cleanup", "*/15 * * * *", "py.cleanup")
    schedulers.append(s)
    await s.tick(T0)
    with pytest.raises(LaunchwrightError) as failed:
        await s.tick(T0 + timedelta(minutes=10))
    slot = datetime(2026, 11, 13, 10, 15, tzinfo=UTC)
    assert failed.value.code == "test.queue.down"
    assert slot_row(db_url, table) == {"next_run_at": slot, "last_run_at": None}
    assert tables.rows(tables.jobs) == []
    down = False
    assert await s.tick(T0 + timedelta(minutes=11)) == 1
    assert [row["dedupe_key"] for row in tables.rows(tables.jobs)] == [slot_key("cleanup", slot)]


async def test_dispatches_before_it_moves_the_row_without_dispatch_in(
    db_url: str, table: str, schedulers: list[Scheduler]
) -> None:
    seen: list[dict[str, Any] | None] = []

    async def dispatch(kind: str, dedupe_key: str) -> str:
        seen.append(await asyncio.to_thread(slot_row, db_url, table))
        return dedupe_key

    lock = LeaderLock(f"py.sched.{uuid.uuid4().hex[:8]}", db_url)
    s = Scheduler(db_url, dispatch, table=table, lock=lock)
    s.add("cleanup", "*/15 * * * *", "py.cleanup")
    schedulers.append(s)
    await s.tick(T0)
    assert await s.tick(T0 + timedelta(minutes=10)) == 1
    slot = datetime(2026, 11, 13, 10, 15, tzinfo=UTC)
    assert seen == [{"next_run_at": slot, "last_run_at": None}]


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


TENANTS = ("0190f0f0-0000-7000-8000-0000000000aa", "0190f0f0-0000-7000-8000-0000000000bb")


@pytest.mark.parametrize("in_transaction", [True, False])
async def test_starts_one_job_per_active_tenant_and_slot(
    db_url: str,
    table: str,
    tables: QueueTables,
    schedulers: list[Scheduler],
    in_transaction: bool,
) -> None:
    manager = QueueManager({"default": "postgres", "drivers": {"postgres": tables.config}})

    async def dispatch(kind: str, dedupe_key: str) -> str:
        return await manager.dispatch(kind, {}, dedupe_key=dedupe_key)

    async def dispatch_in(
        kind: str, dedupe_key: str, conn: psycopg.AsyncConnection[DictRow]
    ) -> str:
        return await manager.dispatch(kind, {}, dedupe_key=dedupe_key, conn=conn)

    async def active() -> tuple[str, ...]:
        return TENANTS

    s = Scheduler(
        db_url,
        dispatch,
        table=table,
        lock=LeaderLock(f"py.sched.{uuid.uuid4().hex[:8]}", db_url),
        dispatch_in=dispatch_in if in_transaction else None,
        active_tenants=active,
    )
    s.add("digest", "*/15 * * * *", "py.digest", tenants="each")
    s.add("cleanup", "*/15 * * * *", "py.cleanup")
    schedulers.append(s)
    await s.tick(T0)
    # The tenant of the code that runs the tick never reaches a schedule with no tenant.
    with as_tenant(TENANTS[0]):
        assert await s.tick(T0 + timedelta(minutes=10)) == 3
    assert await s.tick(T0 + timedelta(minutes=11)) == 0
    slot = datetime(2026, 11, 13, 10, 15, tzinfo=UTC)
    with psycopg.connect(db_url, row_factory=dict_row) as conn:
        found = conn.execute(
            sql.SQL("SELECT kind, tenant_id::text, dedupe_key FROM {}").format(
                sql.Identifier(tables.jobs)
            )
        ).fetchall()
    assert {(r["kind"], r["tenant_id"], r["dedupe_key"]) for r in found} == {
        ("py.cleanup", None, slot_key("cleanup", slot)),
        *(("py.digest", t, job_dedupe_key(t, slot_key("digest", slot))) for t in TENANTS),
    }
