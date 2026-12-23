"""The quota writers on the test Postgres: both runners, the caller's transaction and the limits."""

import asyncio
import uuid
from collections.abc import Iterator
from datetime import UTC, date, datetime, time, timedelta
from typing import Any
from zoneinfo import ZoneInfo

import pytest
from launchwright.db import async_url, create_engine
from launchwright.kernel import LaunchwrightError
from launchwright.ratelimit import (
    QuotaHeld,
    QuotaItem,
    QuotaRefused,
    Quotas,
    QuotaTables,
    RatelimitSettings,
    create_quota_tables_sql,
    quota,
)
from launchwright.testing import FakeClock
from sqlalchemy import Engine, text
from sqlalchemy import create_engine as create_sync_engine
from sqlalchemy.ext.asyncio import AsyncConnection
from sqlalchemy.pool import NullPool

NOW = "2026-05-01T23:30:00Z"
TZ = "Asia/Tokyo"
SUFFIX = uuid.uuid4().hex[:10]
TABLES = QuotaTables(f"lwq_w_{SUFFIX}", f"lwq_r_{SUFFIX}")
QUOTAS = {
    "exports.daily": {"window": "day", "limit": 2, "parent": "exports.group"},
    "exports.group": {"window": "day", "limit": 3, "holdSeconds": 60},
    "sends.x": {"window": "day", "limit": 5},
    "sends.y": {"window": "day", "limit": 5},
}
WINDOW_COLUMNS = "policy, day, ends_at, used, held"
RESERVATION_COLUMNS = "policy, day, owner, cost, state, created_at, expires_at"


@pytest.fixture(scope="module")
def sync_engine(db_url: str) -> Iterator[Engine]:
    engine = create_sync_engine(async_url(db_url), poolclass=NullPool)
    with engine.begin() as conn:
        for ddl in create_quota_tables_sql(TABLES):
            conn.execute(text(ddl))
    yield engine
    with engine.begin() as conn:
        conn.execute(text(f"DROP TABLE IF EXISTS {TABLES.windows}, {TABLES.reservations}"))
    engine.dispose()


@pytest.fixture
def quotas() -> Quotas:
    settings = RatelimitSettings.model_validate({"quotas": QUOTAS})
    return Quotas(settings, clock=FakeClock(NOW), tables=TABLES)


def subject() -> str:
    return f"s-{uuid.uuid4().hex[:8]}"


def items(child: str, group: str, cost: int = 1) -> list[QuotaItem]:
    parents = {"exports.group": group}
    return [QuotaItem("exports.daily", child, cost=cost, tz=TZ, parent_subjects=parents)]


def local_day() -> tuple[date, datetime]:
    """The day in ``TZ`` at ``NOW`` and its next local midnight in UTC."""
    day = datetime.fromisoformat(NOW).astimezone(ZoneInfo(TZ)).date()
    end = datetime.combine(day + timedelta(days=1), time(), ZoneInfo(TZ)).astimezone(UTC)
    return day, end


def rows(engine: Engine, table: str, columns: str, *subjects: str) -> list[dict[str, Any]]:
    sql = f"SELECT {columns} FROM {table} WHERE subject = ANY(:s) ORDER BY policy"
    with engine.connect() as conn:
        return [dict(r) for r in conn.execute(text(sql), {"s": list(subjects)}).mappings()]


def windows(engine: Engine, *subjects: str) -> list[dict[str, Any]]:
    return rows(engine, TABLES.windows, WINDOW_COLUMNS, *subjects)


def reservations(engine: Engine, *subjects: str) -> list[dict[str, Any]]:
    return rows(engine, TABLES.reservations, RESERVATION_COLUMNS, *subjects)


def reserve_sync(engine: Engine, quotas: Quotas, child: str, group: str, cost: int = 1) -> Any:
    with engine.begin() as conn:
        return quota.reserve_sync(conn, quotas, items(child, group, cost), owner="effect:1")


async def reserve_async(db_url: str, quotas: Quotas, child: str, group: str) -> Any:
    engine = create_engine(db_url, poolclass=NullPool)
    try:
        async with engine.begin() as conn:
            return await quota.reserve(conn, quotas, items(child, group), owner="effect:1")
    finally:
        await engine.dispose()


async def settle_async(db_url: str, quotas: Quotas, rid: str, *, commit: bool) -> None:
    engine = create_engine(db_url, poolclass=NullPool)
    try:
        async with engine.begin() as conn:
            if commit:
                await quota.commit(conn, quotas, rid)
            else:
                await quota.release(conn, quotas, rid)
    finally:
        await engine.dispose()


def both(engine: Engine, *subjects: str) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    return windows(engine, *subjects), reservations(engine, *subjects)


def sends(subject: str, *policies: str) -> list[QuotaItem]:
    return [QuotaItem(p, subject, tz=TZ) for p in policies]


async def test_writes_the_same_rows_from_both_runners(
    sync_engine: Engine, db_url: str, quotas: Quotas
) -> None:
    a, ga, b, gb = subject(), subject(), subject(), subject()
    held_sync = reserve_sync(sync_engine, quotas, a, ga)
    held_async = await reserve_async(db_url, quotas, b, gb)
    assert isinstance(held_sync, QuotaHeld)
    assert isinstance(held_async, QuotaHeld)
    assert windows(sync_engine, a, ga) == windows(sync_engine, b, gb)
    assert reservations(sync_engine, a, ga) == reservations(sync_engine, b, gb)
    with sync_engine.begin() as conn:
        quota.commit_sync(conn, quotas, held_sync.id)
    await settle_async(db_url, quotas, held_async.id, commit=True)
    assert windows(sync_engine, a, ga) == windows(sync_engine, b, gb)
    assert [w["used"] for w in windows(sync_engine, a, ga)] == [1, 1]


async def test_releases_with_the_same_rows_from_both_runners(
    sync_engine: Engine, db_url: str, quotas: Quotas
) -> None:
    a, ga, b, gb = subject(), subject(), subject(), subject()
    held_a = reserve_sync(sync_engine, quotas, a, ga)
    held_b = reserve_sync(sync_engine, quotas, b, gb)
    assert isinstance(held_a, QuotaHeld)
    assert isinstance(held_b, QuotaHeld)
    with sync_engine.begin() as conn:
        quota.release_sync(conn, quotas, held_a.id)
    await settle_async(db_url, quotas, held_b.id, commit=False)
    assert both(sync_engine, a, ga) == both(sync_engine, b, gb)
    assert [r["state"] for r in reservations(sync_engine, a, ga)] == ["released", "released"]
    assert [(w["used"], w["held"]) for w in windows(sync_engine, a, ga)] == [(0, 0), (0, 0)]


@pytest.mark.parametrize("settle", [quota.commit_sync, quota.release_sync])
def test_leaves_the_rows_unchanged_after_the_caller_rolls_back_a_settle(
    sync_engine: Engine, quotas: Quotas, settle: Any
) -> None:
    child, group = subject(), subject()
    held = reserve_sync(sync_engine, quotas, child, group)
    assert isinstance(held, QuotaHeld)
    before = both(sync_engine, child, group)
    with sync_engine.connect() as conn:
        tx = conn.begin()
        settle(conn, quotas, held.id)
        tx.rollback()
    assert both(sync_engine, child, group) == before
    assert [r["state"] for r in before[1]] == ["held", "held"]


def test_holds_in_the_local_day_of_the_child_and_the_parent(
    sync_engine: Engine, quotas: Quotas
) -> None:
    child, group = subject(), subject()
    reserve_sync(sync_engine, quotas, child, group, cost=2)
    day, end = local_day()
    assert windows(sync_engine, child, group) == [
        {"policy": "exports.daily", "day": day, "ends_at": end, "used": 0, "held": 2},
        {"policy": "exports.group", "day": day, "ends_at": end, "used": 0, "held": 2},
    ]
    now = quotas.now()
    assert [
        (r["policy"], r["state"], r["cost"], r["expires_at"])
        for r in reservations(sync_engine, child, group)
    ] == [
        ("exports.daily", "held", 2, now + timedelta(seconds=3_600)),
        ("exports.group", "held", 2, now + timedelta(seconds=60)),
    ]


def test_leaves_no_row_after_the_caller_rolls_back(sync_engine: Engine, quotas: Quotas) -> None:
    child, group = subject(), subject()
    with sync_engine.connect() as conn:
        tx = conn.begin()
        held = quota.reserve_sync(conn, quotas, items(child, group), owner="o")
        tx.rollback()
    assert isinstance(held, QuotaHeld)
    assert windows(sync_engine, child, group) == []
    assert reservations(sync_engine, child, group) == []


def test_refuses_over_the_daily_limit_until_the_next_local_day(
    sync_engine: Engine, quotas: Quotas
) -> None:
    child = subject()
    assert isinstance(reserve_sync(sync_engine, quotas, child, subject(), cost=2), QuotaHeld)
    refused = reserve_sync(sync_engine, quotas, child, subject())
    wait = local_day()[1] - quotas.now()
    assert refused == QuotaRefused(int(wait.total_seconds() * 1000), "exports.daily")


def test_refuses_a_child_reserve_over_the_parent_ceiling(
    sync_engine: Engine, quotas: Quotas
) -> None:
    group = subject()
    assert isinstance(reserve_sync(sync_engine, quotas, subject(), group, cost=2), QuotaHeld)
    child = subject()
    refused = reserve_sync(sync_engine, quotas, child, group, cost=2)
    assert isinstance(refused, QuotaRefused)
    assert refused.policy == "exports.group"
    assert [w["held"] for w in windows(sync_engine, child)] == [0]
    assert reservations(sync_engine, child) == []


def test_release_drops_the_hold_and_frees_the_limit(sync_engine: Engine, quotas: Quotas) -> None:
    child, group = subject(), subject()
    held = reserve_sync(sync_engine, quotas, child, group, cost=2)
    assert isinstance(held, QuotaHeld)
    with sync_engine.begin() as conn:
        quota.release_sync(conn, quotas, held.id)
    assert [(w["used"], w["held"]) for w in windows(sync_engine, child, group)] == [(0, 0), (0, 0)]
    assert isinstance(reserve_sync(sync_engine, quotas, child, group, cost=2), QuotaHeld)


def test_changes_nothing_on_a_second_settle(sync_engine: Engine, quotas: Quotas) -> None:
    child, group = subject(), subject()
    held = reserve_sync(sync_engine, quotas, child, group)
    assert isinstance(held, QuotaHeld)
    with sync_engine.begin() as conn:
        quota.commit_sync(conn, quotas, held.id)
        quota.commit_sync(conn, quotas, held.id)
        quota.release_sync(conn, quotas, held.id)
    assert [(w["used"], w["held"]) for w in windows(sync_engine, child, group)] == [(1, 0), (1, 0)]


def test_counts_a_late_commit_of_a_released_hold(sync_engine: Engine, quotas: Quotas) -> None:
    child, group = subject(), subject()
    held = reserve_sync(sync_engine, quotas, child, group)
    assert isinstance(held, QuotaHeld)
    with sync_engine.begin() as conn:
        quota.release_sync(conn, quotas, held.id)
        quota.commit_sync(conn, quotas, held.id)
    assert [(w["used"], w["held"]) for w in windows(sync_engine, child, group)] == [(1, 0), (1, 0)]


def test_refuses_to_settle_an_unknown_reservation(sync_engine: Engine, quotas: Quotas) -> None:
    with sync_engine.begin() as conn, pytest.raises(LaunchwrightError) as info:
        quota.commit_sync(conn, quotas, str(uuid.uuid4()))
    assert info.value.code == "ratelimit.quota.reservation.unknown"


def test_answers_the_counts_of_each_window_of_a_reserve(
    sync_engine: Engine, quotas: Quotas
) -> None:
    child, group = subject(), subject()
    held = reserve_sync(sync_engine, quotas, child, group)
    counts = [(w.policy, w.subject, w.limit, w.used, w.held, w.remaining) for w in held.windows]
    assert counts == [("exports.daily", child, 2, 0, 1, 1), ("exports.group", group, 3, 0, 1, 2)]
    with sync_engine.connect() as conn:
        usage = quota.usage_sync(conn, quotas, "exports.daily", child, tz=TZ)
    assert (held.windows[0], held.windows[0].subject) == (usage, usage.subject)
    refused = reserve_sync(sync_engine, quotas, child, group, 2)
    assert isinstance(refused, QuotaRefused)
    assert [(w.held, w.remaining) for w in refused.windows] == [(1, 1), (1, 2)]


def committed(engine: Engine, quotas: Quotas, child: str, group: str, cost: int) -> str:
    held = reserve_sync(engine, quotas, child, group, cost)
    with engine.begin() as conn:
        quota.commit_sync(conn, quotas, held.id)
    return str(held.id)


def used(engine: Engine, *subjects: str) -> list[int]:
    return [w["used"] for w in windows(engine, *subjects)]


def test_refunds_a_part_of_a_committed_cost_and_at_most_the_rest(
    sync_engine: Engine, quotas: Quotas
) -> None:
    child, group = subject(), subject()
    rid = committed(sync_engine, quotas, child, group, 2)
    with sync_engine.begin() as conn:
        assert quota.refund_sync(conn, quotas, rid, cost=1)
    assert used(sync_engine, child, group) == [1, 1]
    with sync_engine.begin() as conn:
        assert quota.refund_sync(conn, quotas, rid, cost=9)
        assert not quota.refund_sync(conn, quotas, rid)
    assert used(sync_engine, child, group) == [0, 0]


def test_refunds_nothing_of_an_open_hold_and_refuses_an_unknown_id(
    sync_engine: Engine, quotas: Quotas
) -> None:
    child, group = subject(), subject()
    held = reserve_sync(sync_engine, quotas, child, group)
    with sync_engine.begin() as conn:
        assert not quota.refund_sync(conn, quotas, held.id)
    assert [w["held"] for w in windows(sync_engine, child)] == [1]
    with sync_engine.connect() as conn, pytest.raises(LaunchwrightError) as info:
        quota.refund_sync(conn, quotas, str(uuid.uuid4()))
    assert info.value.code == "ratelimit.quota.reservation.unknown"


async def test_refunds_a_reservation_once_when_two_callers_refund_it(
    sync_engine: Engine, db_url: str, quotas: Quotas
) -> None:
    child, group = subject(), subject()
    rid = committed(sync_engine, quotas, child, group, 1)
    committed(sync_engine, quotas, child, group, 1)
    engine = create_engine(db_url, poolclass=NullPool)
    try:
        async with engine.connect() as first, engine.connect() as second, engine.connect() as probe:
            assert await quota.refund(first, quotas, rid)
            pid = (await second.execute(text("SELECT pg_backend_pid()"))).scalar()
            waiting = asyncio.create_task(quota.refund(second, quotas, rid))
            await until_it_waits_on_a_lock(probe, pid)
            await first.commit()
            assert not await waiting
            await second.commit()
    finally:
        await engine.dispose()
    assert used(sync_engine, child, group) == [1, 1]


async def test_makes_a_second_reserve_wait_for_the_first_and_refuses_it(
    sync_engine: Engine, db_url: str, quotas: Quotas
) -> None:
    child, group = subject(), subject()
    engine = create_engine(db_url, poolclass=NullPool)
    try:
        async with engine.connect() as first, engine.connect() as second, engine.connect() as probe:
            await first.begin()
            held = await quota.reserve(first, quotas, items(child, group, 2), owner="a")
            assert isinstance(held, QuotaHeld)
            await second.begin()
            pid = (await second.execute(text("SELECT pg_backend_pid()"))).scalar()
            waiting = asyncio.create_task(
                quota.reserve(second, quotas, items(child, group), owner="b")
            )
            await until_it_waits_on_a_lock(probe, pid)
            await first.commit()
            assert isinstance(await waiting, QuotaRefused)
            await second.commit()
    finally:
        await engine.dispose()


async def until_it_waits_on_a_lock(probe: AsyncConnection, pid: object) -> None:
    sql = text("SELECT wait_event_type FROM pg_stat_activity WHERE pid = :pid")
    while (await probe.execute(sql, {"pid": pid})).scalar() != "Lock":
        await probe.rollback()


async def test_holds_two_new_windows_that_two_callers_name_in_opposite_order(
    db_url: str, quotas: Quotas, sync_engine: Engine
) -> None:
    who = subject()
    engine = create_engine(db_url, poolclass=NullPool)
    try:
        async with engine.connect() as first, engine.connect() as second, engine.connect() as probe:
            await first.begin()
            x = await quota.reserve(first, quotas, sends(who, "sends.x"), owner="a")
            await second.begin()
            pid = (await second.execute(text("SELECT pg_backend_pid()"))).scalar()
            waiting = asyncio.create_task(
                quota.reserve(second, quotas, sends(who, "sends.y", "sends.x"), owner="b")
            )
            await until_it_waits_on_a_lock(probe, pid)
            y = await quota.reserve(first, quotas, sends(who, "sends.y"), owner="a")
            await first.commit()
            xy = await waiting
            await second.commit()
    finally:
        await engine.dispose()
    assert [type(r) for r in (x, y, xy)] == [QuotaHeld, QuotaHeld, QuotaHeld]
    assert [(w["policy"], w["held"]) for w in windows(sync_engine, who)] == [
        ("sends.x", 2),
        ("sends.y", 2),
    ]


async def test_usage_gives_the_used_and_held_counts_of_the_local_day(
    sync_engine: Engine, db_url: str, quotas: Quotas
) -> None:
    child, group = subject(), subject()
    held = reserve_sync(sync_engine, quotas, child, group)
    assert isinstance(held, QuotaHeld)
    with sync_engine.begin() as conn:
        quota.commit_sync(conn, quotas, held.id)
    reserve_sync(sync_engine, quotas, child, group)
    day, end = local_day()
    expected = quota.QuotaUsage(
        "exports.daily", day.isoformat(), 2, 1, 1, 0, int(end.timestamp() * 1000)
    )
    with sync_engine.connect() as conn:
        assert quota.usage_sync(conn, quotas, "exports.daily", child, tz=TZ) == expected
    engine = create_engine(db_url, poolclass=NullPool)
    try:
        async with engine.connect() as conn:
            assert await quota.usage(conn, quotas, "exports.daily", child, tz=TZ) == expected
    finally:
        await engine.dispose()


def test_usage_reads_a_config_limit_in_the_scope_it_gets(sync_engine: Engine) -> None:
    reads: list[tuple[str, dict[str, str]]] = []

    def read(key: str, item: QuotaItem) -> object:
        reads.append((key, dict(item.scope)))
        return {"a1": 4}.get(item.scope.get("account", ""))

    settings = RatelimitSettings.model_validate(
        {"quotas": {"exports.daily": {"window": "day", "limit": {"config": "cap.{format}"}}}}
    )
    scoped = Quotas(settings, read_config=read, clock=FakeClock(NOW), tables=TABLES)
    with sync_engine.connect() as conn:
        found = quota.usage_sync(
            conn,
            scoped,
            "exports.daily",
            subject(),
            vars={"format": "xlsx"},
            scope={"account": "a1"},
        )
    assert (found.limit, found.remaining) == (4, 4)
    assert reads == [("cap.xlsx", {"account": "a1"})]


def test_usage_gives_zero_counts_for_a_subject_with_no_window(
    sync_engine: Engine, quotas: Quotas
) -> None:
    day, end = local_day()
    with sync_engine.connect() as conn:
        found = quota.usage_sync(conn, quotas, "exports.group", subject(), tz=TZ)
    assert found == quota.QuotaUsage(
        "exports.group", day.isoformat(), 3, 0, 0, 3, int(end.timestamp() * 1000)
    )
