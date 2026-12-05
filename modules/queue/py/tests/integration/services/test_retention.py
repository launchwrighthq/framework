"""Retention in Python: a run of ``queue.retention`` deletes the rows that TS
``jobs/retention.job.mts`` deletes, and the schedule takes the TS slot."""

from __future__ import annotations

import logging
import uuid
from collections.abc import AsyncIterator, Iterator
from datetime import UTC, datetime, timedelta

import psycopg
import pytest
from launchwright.queue import (
    RETENTION,
    Effect,
    FakeQueueDriver,
    LeaderLock,
    Outbox,
    Pruned,
    QueueManager,
    QueueSettings,
    RetentionSettings,
    Scheduler,
    SyncWorker,
    retention_job,
    run_retention,
    schedule_retention,
    slot_key,
)
from launchwright.queue.testing import schedules_table_sql
from launchwright.testing import FakeClock

from ...support.queue_tables import QueueTables, queue_tables

T0 = datetime(2026, 11, 13, 10, 7, tzinfo=UTC)
PRUNED = "queue.retention.pruned jobs=2 effects=2 events=2 inbound=1"


@pytest.fixture
def tables(db_url: str) -> Iterator[QueueTables]:
    with queue_tables(db_url) as found:
        yield found


@pytest.fixture
def schedules(db_url: str) -> Iterator[str]:
    name = f"lwq_ret_{uuid.uuid4().hex[:10]}"
    with psycopg.connect(db_url, autocommit=True) as conn:
        for statement in schedules_table_sql(name):
            conn.execute(statement.encode())
    yield name
    with psycopg.connect(db_url, autocommit=True) as conn:
        conn.execute(f'DROP TABLE IF EXISTS "{name}"'.encode())


type Conn = psycopg.Connection[tuple[object, ...]]
type Sent = tuple[str, str]


def insert_job(conn: Conn, t: QueueTables, state: str, age: str) -> str:
    row = conn.execute(
        f'INSERT INTO "{t.jobs}" (kind, state, updated_at)'
        " VALUES ('report.build', %s, now() - %s::interval) RETURNING id".encode(),
        (state, age),
    ).fetchone()
    assert row is not None
    return str(row[0])


def insert_effect(conn: Conn, t: QueueTables, job_id: str | None, state: str, age: str) -> str:
    row = conn.execute(
        f'INSERT INTO "{t.effects}" (job_id, name, key, state, settled_at)'
        " VALUES (%s, 'mail.send', %s, %s, now() - %s::interval) RETURNING id".encode(),
        (job_id, uuid.uuid4().hex, state, age),
    ).fetchone()
    assert row is not None
    return str(row[0])


def seed(t: QueueTables) -> dict[str, str]:
    """Rows on both sides of each age limit of the defaults. Return the ids of the kept rows."""
    with psycopg.connect(t.url, autocommit=True) as conn:
        done = insert_job(conn, t, "succeeded", "8 days")
        dead = insert_job(conn, t, "dead", "8 days")
        running = insert_job(conn, t, "running", "8 days")
        recent = insert_job(conn, t, "succeeded", "1 day")
        insert_effect(conn, t, done, "confirmed", "31 days")
        insert_effect(conn, t, None, "failed", "31 days")
        of_running = insert_effect(conn, t, running, "confirmed", "31 days")
        uncertain = insert_effect(conn, t, done, "uncertain", "31 days")
        young = insert_effect(conn, t, dead, "failed", "1 day")
        outbox = (
            f'INSERT INTO "{t.outbox}" (name, delivered_at, dead_at)'
            " VALUES (%s, now() - %s::interval, now() - %s::interval)"
        )
        conn.execute(outbox.encode(), ("user.delivered_old", "8 days", None))
        conn.execute(outbox.encode(), ("user.dead_old", None, "8 days"))
        conn.execute(outbox.encode(), ("user.delivered_new", "1 day", None))
        conn.execute(outbox.encode(), ("user.pending", None, None))
        inbound = (
            f'INSERT INTO "{t.inbound}" (source, external_id, received_at)'
            " VALUES ('stripe', %s, now() - %s::interval)"
        )
        conn.execute(inbound.encode(), ("evt_old", "31 days"))
        conn.execute(inbound.encode(), ("evt_new", "1 day"))
    return {
        "running": running,
        "recent": recent,
        "of_running": of_running,
        "uncertain": uncertain,
        "young": young,
    }


def remaining(t: QueueTables) -> dict[str, set[str]]:
    with psycopg.connect(t.url) as conn:
        def ids(query: str) -> set[str]:
            return {str(r[0]) for r in conn.execute(query.encode()).fetchall()}

        return {
            "jobs": ids(f"SELECT id FROM \"{t.jobs}\" WHERE kind = 'report.build'"),
            "effects": ids(f'SELECT id FROM "{t.effects}"'),
            "events": ids(f'SELECT name FROM "{t.outbox}"'),
            "inbound": ids(f'SELECT external_id FROM "{t.inbound}"'),
        }


def expected(kept: dict[str, str]) -> dict[str, set[str]]:
    return {
        "jobs": {kept["running"], kept["recent"]},
        "effects": {kept["of_running"], kept["uncertain"], kept["young"]},
        "events": {"user.delivered_new", "user.pending"},
        "inbound": {"evt_new"},
    }


def manager_of(t: QueueTables) -> QueueManager:
    return QueueManager({"default": "postgres", "drivers": {"postgres": t.config}})


async def test_deletes_old_ended_rows_and_keeps_a_running_job_in_the_async_worker(
    tables: QueueTables, caplog: pytest.LogCaptureFixture
) -> None:
    kept = seed(tables)
    manager = manager_of(tables)
    prune = retention_job(manager, Outbox(tables.url, table=tables.outbox))
    await manager.dispatch(prune, {})
    with caplog.at_level(logging.INFO, logger="launchwright.queue"):
        assert await manager.worker([prune]).run_once() == 1
    assert remaining(tables) == expected(kept)
    assert PRUNED in [r.getMessage() for r in caplog.records]


async def fake_job(driver: FakeQueueDriver, state: str, age: timedelta) -> str:
    job_id = await driver.enqueue("report.build", {}, tenant_id=None)
    driver.jobs[job_id].state = state
    driver.jobs[job_id].updated_at = driver.clock.now() - age
    return job_id


def fake_effect(driver: FakeQueueDriver, job_id: str | None, state: str, age: timedelta) -> str:
    effect_id = uuid.uuid4().hex
    fields = (effect_id, job_id, "mail.send", effect_id, state, "reconcile", {}, None, None, 0, 0)
    settled = driver.clock.now() - age
    driver.effects.rows[effect_id] = Effect(*fields, None, None, settled_at=settled)
    return effect_id


async def test_prunes_the_jobs_and_effects_of_the_fake_driver_as_the_ts_fake_does(
    tables: QueueTables, clock: FakeClock
) -> None:
    driver = FakeQueueDriver(clock)
    old = timedelta(days=31)
    done = await fake_job(driver, "succeeded", old)
    running = await fake_job(driver, "running", old)
    recent = await fake_job(driver, "dead", timedelta(days=1))
    fake_effect(driver, done, "confirmed", old)
    of_running = fake_effect(driver, running, "failed", old)
    uncertain = fake_effect(driver, None, "uncertain", old)
    young = fake_effect(driver, recent, "confirmed", timedelta(days=1))
    outbox = Outbox(tables.url, table=tables.outbox)
    pruned = await run_retention(driver, outbox, RetentionSettings(), clock)
    assert pruned == Pruned(jobs=1, effects=1, events=0, inbound=0)
    assert set(driver.jobs) == {running, recent}
    assert set(driver.effects.rows) == {of_running, uncertain, young}


@pytest.fixture
def sync_manager(tables: QueueTables) -> QueueManager:
    return manager_of(tables)


@pytest.fixture
def sync_worker(sync_manager: QueueManager, tables: QueueTables) -> Iterator[SyncWorker]:
    prune = retention_job(sync_manager, Outbox(tables.url, table=tables.outbox), sync=True)
    worker = sync_manager.sync_worker([prune])
    yield worker
    worker.close()


def test_deletes_old_ended_rows_and_keeps_a_running_job_in_the_sync_worker(
    tables: QueueTables,
    sync_manager: QueueManager,
    sync_worker: SyncWorker,
    caplog: pytest.LogCaptureFixture,
) -> None:
    kept = seed(tables)
    sync_worker.runner.run(sync_manager.dispatch(RETENTION, {}))
    with caplog.at_level(logging.INFO, logger="launchwright.queue"):
        assert sync_worker.run_once() == 1
    assert remaining(tables) == expected(kept)
    assert PRUNED in [r.getMessage() for r in caplog.records]


@pytest.fixture
async def scheduler(db_url: str, schedules: str) -> AsyncIterator[tuple[Scheduler, list[Sent]]]:
    sent: list[Sent] = []

    async def dispatch(kind: str, dedupe_key: str) -> str:
        sent.append((kind, dedupe_key))
        return dedupe_key

    lock = LeaderLock(f"py.retention.{uuid.uuid4().hex[:8]}", db_url)
    made = Scheduler(db_url, dispatch, table=schedules, lock=lock)
    yield made, sent
    await made.stop()


@pytest.mark.parametrize("enabled", [True, False])
async def test_registers_the_ts_schedule_only_when_retention_is_enabled(
    db_url: str, schedules: str, scheduler: tuple[Scheduler, list[Sent]], enabled: bool
) -> None:
    made, sent = scheduler
    settings = QueueSettings.model_validate({"retention": {"enabled": enabled}})
    assert schedule_retention(made, settings) is enabled
    await made.tick(T0)
    await made.tick(T0 + timedelta(minutes=11))
    slot = datetime(2026, 11, 13, 10, 17, tzinfo=UTC)
    assert sent == ([(RETENTION, slot_key(RETENTION, slot))] if enabled else [])
    with psycopg.connect(db_url) as conn:
        rows = conn.execute(f'SELECT name, cron, kind FROM "{schedules}"'.encode()).fetchall()
    assert rows == ([(RETENTION, settings.retention.cron, RETENTION)] if enabled else [])
