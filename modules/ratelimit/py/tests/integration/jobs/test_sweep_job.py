"""The ``ratelimit.sweep`` job: the TS leader lock, the log lines and the schedule."""

import inspect
import logging
import uuid
from collections.abc import AsyncIterator, Iterator
from datetime import datetime, timedelta

import pytest
from launchwright.db import create_engine
from launchwright.kernel import BootError
from launchwright.queue import LeaderLock, QueueManager, Scheduler, SyncWorker
from launchwright.queue.testing import effects_table_sql, jobs_table_sql
from launchwright.ratelimit import (
    Quotas,
    QuotaTables,
    RatelimitSettings,
    SweepCounts,
    create_table_sql,
)
from launchwright.ratelimit.jobs.sweep_job import SWEEP, run_sweep, schedule_sweep, sweep_job
from launchwright.ratelimit.services.quota_sql import create_quota_tables_sql
from launchwright.testing import FakeClock
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine
from sqlalchemy.pool import NullPool

TABLES = QuotaTables(f"lwsj_w_{uuid.uuid4().hex[:10]}", f"lwsj_r_{uuid.uuid4().hex[:10]}")
QUOTAS = {"exports.daily": {"window": "day", "limit": 1}}
LOG = logging.getLogger("tests.ratelimit.sweep")


@pytest.fixture
async def engine(db_url: str) -> AsyncIterator[AsyncEngine]:
    engine = create_engine(db_url, poolclass=NullPool)
    async with engine.begin() as conn:
        for ddl in create_quota_tables_sql(TABLES):
            await conn.execute(text(ddl))
    yield engine
    async with engine.begin() as conn:
        await conn.execute(text(f"DROP TABLE IF EXISTS {TABLES.windows}, {TABLES.reservations}"))
    await engine.dispose()


@pytest.fixture
async def holder(db_url: str) -> AsyncIterator[LeaderLock]:
    lock = LeaderLock(SWEEP, db_url)
    yield lock
    await lock.release()


def quotas_of(section: dict[str, object]) -> Quotas:
    settings = RatelimitSettings.model_validate(section)
    return Quotas(settings, clock=FakeClock("2026-05-01T12:00:00Z"), tables=TABLES)


async def test_logs_the_counts_of_a_sweep_under_the_leader_lock(
    engine: AsyncEngine, db_url: str, caplog: pytest.LogCaptureFixture
) -> None:
    lock = LeaderLock(SWEEP, db_url)
    with caplog.at_level(logging.INFO, logger=LOG.name):
        counts = await run_sweep(engine, quotas_of({"quotas": QUOTAS}), lock, LOG)
    assert counts == SweepCounts(0, 0, 0)
    assert not lock.held
    assert [r.getMessage() for r in caplog.records] == [
        "ratelimit.sweep.done deleted=0 holdsExpired=0 quotaRowsDeleted=0"
    ]


async def test_skips_the_sweep_while_another_process_holds_the_lock(
    engine: AsyncEngine, db_url: str, holder: LeaderLock, caplog: pytest.LogCaptureFixture
) -> None:
    assert await holder.acquire()
    with caplog.at_level(logging.INFO, logger=LOG.name):
        counts = await run_sweep(
            engine, quotas_of({"quotas": QUOTAS}), LeaderLock(SWEEP, db_url), LOG
        )
    assert counts is None
    assert [r.getMessage() for r in caplog.records] == [
        "ratelimit.sweep.skipped reason=another process holds the leader lock"
    ]


class Added:
    def __init__(self) -> None:
        self.calls: list[tuple[str, str, str]] = []

    def add(self, name: str, cron: str, kind: str) -> None:
        self.calls.append((name, cron, kind))


@pytest.mark.parametrize(
    ("section", "calls"),
    [
        ({"quotas": QUOTAS}, [(SWEEP, "*/10 * * * *", SWEEP)]),
        ({"store": "database", "sweep": {"cron": "*/5 * * * *"}}, [(SWEEP, "*/5 * * * *", SWEEP)]),
        ({"quotas": QUOTAS, "sweep": {"enabled": False}}, []),
        ({"store": "memory"}, []),
    ],
)
def test_adds_the_ts_schedule_only_when_a_store_or_quota_needs_it(
    section: dict[str, object], calls: list[tuple[str, str, str]]
) -> None:
    added = Added()
    assert schedule_sweep(added, quotas_of(section)) is bool(calls)
    assert added.calls == calls


async def no_dispatch(kind: str, key: str) -> str:
    raise AssertionError(f"the scheduler dispatched {kind} {key}")


def test_refuses_a_bad_cron_with_the_ts_boot_error(db_url: str) -> None:
    scheduler = Scheduler(db_url, no_dispatch)
    quotas = quotas_of({"quotas": QUOTAS, "sweep": {"cron": "every ten minutes"}})
    with pytest.raises(BootError) as info:
        schedule_sweep(scheduler, quotas)
    found = info.value
    assert (found.code, found.module, found.reason) == (
        "ratelimit.boot",
        "ratelimit",
        'key "ratelimit.sweep.cron" is not a valid cron ("every ten minutes")',
    )


def test_gives_the_async_handler_by_default_and_a_def_handler_with_sync(db_url: str) -> None:
    engine = create_engine(db_url, poolclass=NullPool)
    quotas = quotas_of({"quotas": QUOTAS})
    default = sweep_job(engine, quotas, url=db_url)
    sync = sweep_job(engine, quotas, url=db_url, sync=True)
    assert inspect.iscoroutinefunction(default.handle)
    assert not inspect.iscoroutinefunction(sync.handle)
    assert (sync.kind, sync.max_attempts) == (default.kind, default.max_attempts) == (SWEEP, 3)


NOW = "2026-05-01T12:00:00Z"
SYNC_SUFFIX = uuid.uuid4().hex[:10]
BUCKETS = f"lwsj_b_{SYNC_SUFFIX}"
JOBS = f"lwsj_j_{SYNC_SUFFIX}"
EFFECTS = f"lwsj_e_{SYNC_SUFFIX}"


async def execute(engine: AsyncEngine, *statements: str) -> None:
    async with engine.begin() as conn:
        for statement in statements:
            await conn.execute(text(statement))


async def column(engine: AsyncEngine, sql: str) -> list[object]:
    async with engine.connect() as conn:
        return list((await conn.execute(text(sql))).scalars())


@pytest.fixture
def sync_queue(db_url: str) -> Iterator[tuple[SyncWorker, QueueManager, AsyncEngine]]:
    """A ``SyncWorker`` with the sync sweep, and the engine of the sweep on its runner loop."""
    engine = create_engine(db_url, poolclass=NullPool)
    store = {"store": "database", "drivers": {"database": {"url": db_url, "table": BUCKETS}}}
    quotas = Quotas(RatelimitSettings.model_validate(store), clock=FakeClock(NOW), tables=TABLES)
    driver = {"url": db_url, "table": JOBS, "effectsTable": EFFECTS}
    manager = QueueManager({"default": "postgres", "drivers": {"postgres": driver}})
    worker = manager.sync_worker([sweep_job(engine, quotas, url=db_url, sync=True)])
    ddl = [*jobs_table_sql(JOBS), *effects_table_sql(EFFECTS), create_table_sql(BUCKETS)]
    worker.runner.run(execute(engine, *ddl))
    yield worker, manager, engine
    worker.runner.run(execute(engine, f'DROP TABLE IF EXISTS "{JOBS}", "{EFFECTS}", {BUCKETS}'))
    worker.runner.run(engine.dispose())
    worker.close()


def test_runs_the_sync_sweep_on_a_sync_worker_and_deletes_an_expired_bucket(
    sync_queue: tuple[SyncWorker, QueueManager, AsyncEngine], caplog: pytest.LogCaptureFixture
) -> None:
    worker, manager, engine = sync_queue
    now = datetime.fromisoformat(NOW)
    insert = (
        f"INSERT INTO {BUCKETS} (key, count, prev, start, allowed, expires_at) "
        "VALUES ('{}', 1, 0, 0, true, '{}')"
    )
    expired = insert.format("old", (now - timedelta(seconds=1)).isoformat())
    live = insert.format("live", (now + timedelta(hours=1)).isoformat())
    worker.runner.run(execute(engine, expired, live))
    job_id = worker.runner.run(manager.dispatch(SWEEP, {}))
    with caplog.at_level(logging.INFO):
        assert worker.run_once() == 1
    assert worker.runner.run(column(engine, f"SELECT key FROM {BUCKETS}")) == ["live"]
    jobs = f"SELECT state FROM \"{JOBS}\" WHERE id = '{job_id}'"
    assert worker.runner.run(column(engine, jobs)) == ["succeeded"]
    assert "ratelimit.sweep.done deleted=1 holdsExpired=0 quotaRowsDeleted=0" in [
        r.getMessage() for r in caplog.records
    ]
