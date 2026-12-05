"""The Python outbox relay on the worker database of lw test: the run under leader lock
``queue.outbox`` and the TS schedule ``queue.outbox_relay``."""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator, Iterator
from datetime import UTC, datetime, timedelta

import psycopg
import pytest
from launchwright.queue import (
    OUTBOX_LOCK,
    OUTBOX_RELAY,
    EventEnvelope,
    FakeQueueDriver,
    LeaderLock,
    Outbox,
    OutboxEvent,
    QueueSettings,
    Scheduler,
    SyncWorker,
    relay_job,
    run_relay,
    schedule_relay,
    slot_key,
    write_outbox,
)
from launchwright.queue.testing import outbox_table_sql, schedules_table_sql

T0 = datetime(2026, 11, 13, 10, 7, tzinfo=UTC)

type Sent = tuple[str, str]


@pytest.fixture
def table(db_url: str) -> Iterator[str]:
    name = f"lwq_relay_{uuid.uuid4().hex[:10]}"
    with psycopg.connect(db_url, autocommit=True) as conn:
        for statement in outbox_table_sql(name):
            conn.execute(statement.encode())
    yield name
    with psycopg.connect(db_url, autocommit=True) as conn:
        conn.execute(f'DROP TABLE IF EXISTS "{name}_deliveries", "{name}"'.encode())


@pytest.fixture
async def other_relay(db_url: str) -> AsyncIterator[LeaderLock]:
    lock = LeaderLock(OUTBOX_LOCK, db_url)
    yield lock
    await lock.release()


async def write_events(db_url: str, table: str, count: int) -> None:
    async with await psycopg.AsyncConnection.connect(db_url) as conn, conn.transaction():
        for n in range(count):
            await write_outbox(conn, OutboxEvent("media.render_done", {"n": n}), table=table)


async def test_drains_the_outbox_under_the_relay_lock(db_url: str, table: str) -> None:
    seen: list[EventEnvelope] = []
    box = Outbox(db_url, table=table, batch=2)
    box.on("media.render_done", lambda e: seen.append(e))
    await write_events(db_url, table, 3)
    assert await run_relay(box) == 3
    assert sorted(e.payload["n"] for e in seen) == [0, 1, 2]


async def test_delivers_nothing_while_another_relay_holds_the_lock(
    db_url: str, table: str, other_relay: LeaderLock
) -> None:
    seen: list[EventEnvelope] = []
    box = Outbox(db_url, table=table)
    box.on("media.render_done", lambda e: seen.append(e))
    await write_events(db_url, table, 1)
    assert await other_relay.acquire() is True
    assert (await run_relay(box), seen) == (0, [])


@pytest.fixture
def relay_worker(db_url: str, table: str) -> Iterator[tuple[SyncWorker, list[EventEnvelope]]]:
    seen: list[EventEnvelope] = []
    box = Outbox(db_url, table=table)
    box.on("media.render_done", lambda e: seen.append(e))
    worker = SyncWorker(FakeQueueDriver(), [relay_job(box, sync=True)])
    yield worker, seen
    worker.close()


def test_runs_the_relay_job_on_the_sync_worker(
    db_url: str, table: str, relay_worker: tuple[SyncWorker, list[EventEnvelope]]
) -> None:
    worker, seen = relay_worker
    worker.runner.run(write_events(db_url, table, 1))
    job_id = worker.runner.run(worker.driver.enqueue(OUTBOX_RELAY, {}, tenant_id=None))
    assert worker.run_once() == 1
    driver = worker.driver
    assert isinstance(driver, FakeQueueDriver)
    assert (len(seen), driver.jobs[job_id].state) == (1, "succeeded")


@pytest.fixture
def schedules(db_url: str) -> Iterator[str]:
    name = f"lwq_rel_{uuid.uuid4().hex[:10]}"
    with psycopg.connect(db_url, autocommit=True) as conn:
        for statement in schedules_table_sql(name):
            conn.execute(statement.encode())
    yield name
    with psycopg.connect(db_url, autocommit=True) as conn:
        conn.execute(f'DROP TABLE IF EXISTS "{name}"'.encode())


@pytest.fixture
async def scheduler(db_url: str, schedules: str) -> AsyncIterator[tuple[Scheduler, list[Sent]]]:
    sent: list[Sent] = []

    async def dispatch(kind: str, dedupe_key: str) -> str:
        sent.append((kind, dedupe_key))
        return dedupe_key

    lock = LeaderLock(f"py.relay.{uuid.uuid4().hex[:8]}", db_url)
    made = Scheduler(db_url, dispatch, table=schedules, lock=lock)
    yield made, sent
    await made.stop()


@pytest.mark.parametrize("relay", [True, False])
async def test_registers_the_ts_relay_schedule_only_when_the_relay_is_on(
    scheduler: tuple[Scheduler, list[Sent]], relay: bool
) -> None:
    made, sent = scheduler
    settings = QueueSettings.model_validate({"outbox": {"relay": relay}})
    assert schedule_relay(made, settings) is relay
    await made.tick(T0)
    await made.tick(T0 + timedelta(seconds=6))
    slot = datetime(2026, 11, 13, 10, 7, 5, tzinfo=UTC)
    assert sent == ([(OUTBOX_RELAY, slot_key(OUTBOX_RELAY, slot))] if relay else [])
