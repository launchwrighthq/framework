"""quota_holder: the EffectQuota of queue effects, one transaction per operation."""

import uuid
from collections.abc import AsyncIterator

import pytest
from launchwright.db import create_engine
from launchwright.ratelimit import (
    QuotaHeld,
    QuotaRefused,
    Quotas,
    QuotaTables,
    RatelimitSettings,
    create_quota_tables_sql,
    quota_holder,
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
