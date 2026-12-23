"""quota_holder: the EffectQuota of queue effects, one transaction per operation."""

import uuid
from collections.abc import AsyncIterator

import pytest
from launchwright.db import create_engine
from launchwright.kernel import EventBus
from launchwright.ratelimit import (
    QuotaHeld,
    QuotaHolder,
    QuotaRefused,
    Quotas,
    QuotaTables,
    RatelimitSettings,
    create_quota_tables_sql,
    quota_holder,
)
from launchwright.ratelimit.services.events import (
    QUOTA_COMMITTED,
    QUOTA_REFUNDED,
    QUOTA_RELEASED,
    QUOTA_RESERVED,
)
from launchwright.testing import FakeClock
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine
from sqlalchemy.pool import NullPool

TABLES = QuotaTables(f"lwqh_w_{uuid.uuid4().hex[:10]}", f"lwqh_r_{uuid.uuid4().hex[:10]}")
ITEM = {"policy": "exports.daily", "subject": "acc-1"}


@pytest.fixture
async def engine(db_url: str) -> AsyncIterator[AsyncEngine]:
    engine = create_engine(db_url, poolclass=NullPool)
    async with engine.begin() as conn:
        for ddl in create_quota_tables_sql(TABLES):
            await conn.execute(text(ddl))
        await conn.execute(text(f"TRUNCATE {TABLES.windows}, {TABLES.reservations}"))
    yield engine
    async with engine.begin() as conn:
        await conn.execute(text(f"DROP TABLE IF EXISTS {TABLES.windows}, {TABLES.reservations}"))
    await engine.dispose()


def quotas() -> Quotas:
    settings = RatelimitSettings.model_validate(
        {"quotas": {"exports.daily": {"window": "day", "limit": 1}}}
    )
    return Quotas(settings, clock=FakeClock("2026-05-01T12:00:00Z"), tables=TABLES)


async def state(engine: AsyncEngine) -> tuple[int, int, list[str]]:
    async with engine.connect() as conn:
        used, held = (await conn.execute(text(f"SELECT used, held FROM {TABLES.windows}"))).one()
        states = (await conn.execute(text(f"SELECT state FROM {TABLES.reservations}"))).scalars()
        return int(used), int(held), sorted(states)


async def test_commits_a_hold_at_confirm_and_refuses_the_next(engine: AsyncEngine) -> None:
    holder = quota_holder(engine, quotas())
    held = await holder.reserve([ITEM], "effect:1")
    assert isinstance(held, QuotaHeld)
    await holder.commit(held.id)
    assert await state(engine) == (1, 0, ["committed"])
    assert isinstance(await holder.reserve([ITEM], "effect:2"), QuotaRefused)


async def test_releases_a_hold_at_failed_and_frees_the_quota(engine: AsyncEngine) -> None:
    holder = quota_holder(engine, quotas())
    held = await holder.reserve([ITEM], "effect:1")
    assert isinstance(held, QuotaHeld)
    await holder.release(held.id)
    await holder.release(held.id)
    assert await state(engine) == (0, 0, ["released"])
    assert isinstance(await holder.reserve([ITEM], "effect:2"), QuotaHeld)


async def test_emits_one_event_per_reserve_commit_and_release_that_moves_a_hold(
    engine: AsyncEngine,
) -> None:
    seen: list[tuple[str, object]] = []
    bus = EventBus()
    for event in (QUOTA_RESERVED, QUOTA_COMMITTED, QUOTA_RELEASED):
        bus.on(event, lambda p, name=event.name: seen.append((name, p)))
    holder = quota_holder(engine, quotas(), events=bus)
    kept = await holder.reserve([ITEM], "effect:1")
    assert isinstance(kept, QuotaHeld)
    assert isinstance(await holder.reserve([ITEM], "effect:2"), QuotaRefused)
    await holder.release(kept.id)
    await holder.release(kept.id)
    taken = await holder.reserve([ITEM], "effect:3")
    assert isinstance(taken, QuotaHeld)
    await holder.commit(taken.id)
    await holder.commit(taken.id)
    items = [{"policy": "exports.daily", "subject": "acc-1", "cost": 1}]
    assert seen == [
        (
            "ratelimit.quota_reserved",
            {"reservationId": kept.id, "owner": "effect:1", "items": items},
        ),
        ("ratelimit.quota_released", {"reservationId": kept.id}),
        (
            "ratelimit.quota_reserved",
            {"reservationId": taken.id, "owner": "effect:3", "items": items},
        ),
        ("ratelimit.quota_committed", {"reservationId": taken.id}),
    ]


async def test_refunds_a_committed_reservation_once_with_one_event(engine: AsyncEngine) -> None:
    seen: list[object] = []
    bus = EventBus()
    bus.on(QUOTA_REFUNDED, seen.append)
    holder = QuotaHolder(engine, quotas(), events=bus)
    held = await holder.reserve([ITEM], "effect:1")
    assert isinstance(held, QuotaHeld)
    await holder.commit(held.id)
    assert await holder.refund(held.id)
    assert not await holder.refund(held.id)
    assert await state(engine) == (0, 0, ["committed"])
    assert seen == [{"reservationId": held.id, "cost": 1}]


async def test_returns_each_committed_change_when_an_event_handler_fails(
    engine: AsyncEngine, caplog: pytest.LogCaptureFixture
) -> None:
    def down(_payload: object) -> None:
        raise RuntimeError("handler down")

    bus = EventBus()
    for event in (QUOTA_RESERVED, QUOTA_COMMITTED):
        bus.on(event, down)
    holder = quota_holder(engine, quotas(), events=bus)
    with caplog.at_level("ERROR", logger="launchwright.ratelimit"):
        held = await holder.reserve([ITEM], "effect:1")
        assert isinstance(held, QuotaHeld)
        await holder.commit(held.id)
    assert await state(engine) == (1, 0, ["committed"])
    assert [r.getMessage() for r in caplog.records if r.name == "launchwright.ratelimit"] == [
        f"ratelimit.quota.event: event ratelimit.quota_reserved of reservation {held.id} failed",
        f"ratelimit.quota.event: event ratelimit.quota_committed of reservation {held.id} failed",
    ]
