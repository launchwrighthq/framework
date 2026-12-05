"""The sweep of ``ratelimit.sweep`` on the test Postgres: buckets, quota holds and old rows."""

import uuid
from collections.abc import AsyncIterator
from datetime import datetime, timedelta

import pytest
from launchwright.db import create_engine
from launchwright.queue.testing import effects_table_sql
from launchwright.ratelimit import (
    QuotaHeld,
    QuotaItem,
    Quotas,
    QuotaTables,
    QuotaUsage,
    RatelimitSettings,
    SweepCounts,
    create_quota_tables_sql,
    create_table_sql,
    quota,
    sweep,
)
from launchwright.testing import FakeClock
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine
from sqlalchemy.pool import NullPool

NOW = "2026-05-01T12:00:00Z"
SUFFIX = uuid.uuid4().hex[:10]
TABLES = QuotaTables(f"lws_w_{SUFFIX}", f"lws_r_{SUFFIX}", f"lws_e_{SUFFIX}")
BUCKETS = f"lws_b_{SUFFIX}"
HOLD_SECONDS = 60
LIMIT = 5


@pytest.fixture
async def engine(db_url: str) -> AsyncIterator[AsyncEngine]:
    engine = create_engine(db_url, poolclass=NullPool)
    async with engine.begin() as conn:
        for ddl in [
            *create_quota_tables_sql(TABLES),
            *effects_table_sql(TABLES.effects),
            create_table_sql(BUCKETS),
        ]:
            await conn.execute(text(ddl))
    yield engine
    async with engine.begin() as conn:
        names = f"{TABLES.windows}, {TABLES.reservations}, {TABLES.effects}, {BUCKETS}"
        await conn.execute(text(f"DROP TABLE IF EXISTS {names}"))
    await engine.dispose()


def quotas_of(clock: FakeClock, *, store: str = "memory", batch: int = 1_000) -> Quotas:
    settings = RatelimitSettings.model_validate(
        {
            "store": store,
            "drivers": {"database": {"url": "postgresql://unused/db", "table": BUCKETS}},
            "quotas": {
                "exports.daily": {"window": "day", "limit": LIMIT, "holdSeconds": HOLD_SECONDS}
            },
            "sweep": {"batch": batch},
        }
    )
    return Quotas(settings, clock=clock, tables=TABLES)


async def insert_effect(engine: AsyncEngine, state: str) -> str:
    sql = f"INSERT INTO {TABLES.effects} (name, key, state) VALUES ('p', :k, :s) RETURNING id"
    async with engine.begin() as conn:
        row = (await conn.execute(text(sql), {"k": uuid.uuid4().hex, "s": state})).one()
    return str(row[0])


async def hold(engine: AsyncEngine, quotas: Quotas, owner: str) -> str:
    async with engine.begin() as conn:
        held = await quota.reserve(conn, quotas, [QuotaItem("exports.daily", "acc-1")], owner=owner)
    assert isinstance(held, QuotaHeld)
    return held.id


async def states(engine: AsyncEngine, *ids: str) -> list[str]:
    sql = f"SELECT state FROM {TABLES.reservations} WHERE id = CAST(:id AS uuid)"
    async with engine.connect() as conn:
        return [(await conn.execute(text(sql), {"id": i})).scalar_one() for i in ids]


async def insert_bucket(engine: AsyncEngine, key: str, expires_at: datetime) -> None:
    sql = (
        f"INSERT INTO {BUCKETS} (key, count, prev, start, allowed, expires_at) "
        "VALUES (:k, 1, 0, 0, true, :e)"
    )
    async with engine.begin() as conn:
        await conn.execute(text(sql), {"k": key, "e": expires_at})


async def bucket_keys(engine: AsyncEngine) -> list[str]:
    async with engine.connect() as conn:
        rows = await conn.execute(text(f"SELECT key FROM {BUCKETS} ORDER BY key"))
        return list(rows.scalars())


async def rows_left(engine: AsyncEngine) -> tuple[list[tuple[str, int]], list[str]]:
    """The day and the used plus held of each window, and the ids of the reservations."""
    async with engine.connect() as conn:
        windows = await conn.execute(
            text(f"SELECT CAST(day AS text), used + held FROM {TABLES.windows} ORDER BY day")
        )
        holds = await conn.execute(text(f"SELECT CAST(id AS text) FROM {TABLES.reservations}"))
        return [(str(r[0]), int(r[1])) for r in windows], list(holds.scalars())


def ms(iso: str) -> int:
    return int(datetime.fromisoformat(iso).timestamp() * 1000)


async def test_expires_a_held_reservation_and_commits_one_whose_effect_is_confirmed(
    engine: AsyncEngine,
) -> None:
    clock = FakeClock(NOW)
    quotas = quotas_of(clock)
    confirmed = await hold(engine, quotas, await insert_effect(engine, "confirmed"))
    submitted = await hold(engine, quotas, await insert_effect(engine, "submitted"))
    failed = await hold(engine, quotas, await insert_effect(engine, "failed"))
    loose = await hold(engine, quotas, "no-effect")
    clock.step(HOLD_SECONDS)
    assert await sweep(engine, quotas) == SweepCounts(0, 3, 0)
    assert await states(engine, confirmed, submitted, failed, loose) == [
        "committed",
        "held",
        "expired",
        "expired",
    ]
    async with engine.connect() as conn:
        found = await quota.usage(conn, quotas, "exports.daily", "acc-1")
    assert found == QuotaUsage(
        "exports.daily", "2026-05-01", LIMIT, 1, 1, LIMIT - 2, ms("2026-05-02T00:00:00+00:00")
    )


async def test_expires_every_due_hold_when_the_effect_table_is_missing(
    engine: AsyncEngine,
) -> None:
    clock = FakeClock(NOW)
    quotas = quotas_of(clock)
    held = await hold(engine, quotas, await insert_effect(engine, "submitted"))
    clock.step(HOLD_SECONDS)
    tables = QuotaTables(TABLES.windows, TABLES.reservations, f"lws_none_{SUFFIX}")
    missing = Quotas(quotas.settings, clock=clock, tables=tables)
    assert await sweep(engine, missing) == SweepCounts(0, 1, 0)
    assert await states(engine, held) == ["expired"]


async def test_deletes_the_expired_buckets_in_batches_and_keeps_a_live_one(
    engine: AsyncEngine,
) -> None:
    quotas = quotas_of(FakeClock(NOW), store="database", batch=2)
    now = datetime.fromisoformat(NOW)
    for key in ("a", "b", "c"):
        await insert_bucket(engine, key, now - timedelta(seconds=1))
    await insert_bucket(engine, "live", now + timedelta(hours=1))
    assert await sweep(engine, quotas) == SweepCounts(3, 0, 0)
    assert await bucket_keys(engine) == ["live"]


async def test_prunes_settled_rows_older_than_quota_days_and_keeps_an_open_hold(
    engine: AsyncEngine,
) -> None:
    clock = FakeClock("2026-03-01T12:00:00Z")
    quotas = quotas_of(clock)
    settled = await hold(engine, quotas, "no-effect")
    open_hold = await hold(engine, quotas, await insert_effect(engine, "submitted"))
    clock.step(86_400)
    async with engine.begin() as conn:
        await quota.commit(conn, quotas, settled)
    await hold(engine, quotas, "no-effect")
    clock.set(NOW)
    assert await sweep(engine, quotas) == SweepCounts(0, 1, 3)
    assert await rows_left(engine) == ([("2026-03-01", 2)], [open_hold])


async def test_stops_between_batches_when_stop_turns_true(engine: AsyncEngine) -> None:
    quotas = quotas_of(FakeClock(NOW), store="database", batch=2)
    now = datetime.fromisoformat(NOW)
    for key in ("a", "b", "c"):
        await insert_bucket(engine, key, now - timedelta(seconds=1))
    asked: list[bool] = []

    def stop() -> bool:
        asked.append(True)
        return len(asked) > 1

    assert await sweep(engine, quotas, stop=stop) == SweepCounts(2, 0, 0)
    assert len(await bucket_keys(engine)) == 1
