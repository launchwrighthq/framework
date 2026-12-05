"""scoped_read on the test Postgres: a quota limit on a ``merge`` key reads the merged value."""

import json
import uuid
from collections.abc import AsyncIterator

import pytest
from launchwright.config import ConfigReader, ConfigRegistry, config_key
from launchwright.db import create_engine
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
from launchwright.ratelimit.services.quota_config import scoped_read
from launchwright.testing import FakeClock
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine
from sqlalchemy.pool import NullPool

SUFFIX = uuid.uuid4().hex[:10]
TABLES = QuotaTables(f"lwqc_w_{SUFFIX}", f"lwqc_r_{SUFFIX}")
OVERRIDES = f"lwqc_o_{SUFFIX}"
CEILING = config_key(
    "exports.ceiling",
    {"type": "integer", "minimum": 0},
    "Most exports per day at every level",
    default=100,
    scopes=("group",),
    merge="min",
)
SETTINGS = {"quotas": {"exports.daily": {"window": "day", "limit": {"config": "exports.ceiling"}}}}


@pytest.fixture
async def engine(db_url: str) -> AsyncIterator[AsyncEngine]:
    engine = create_engine(db_url, poolclass=NullPool)
    overrides = (
        f'CREATE TABLE "{OVERRIDES}" (key text NOT NULL, scope text NOT NULL,'
        " scope_id text NOT NULL DEFAULT '', value jsonb NOT NULL, updated_by text NOT NULL,"
        " reason text NOT NULL, updated_at timestamp with time zone NOT NULL DEFAULT now(),"
        " PRIMARY KEY (key, scope, scope_id))"
    )
    async with engine.begin() as conn:
        for ddl in [*create_quota_tables_sql(TABLES), overrides]:
            await conn.execute(text(ddl))
    yield engine
    async with engine.begin() as conn:
        names = f'{TABLES.windows}, {TABLES.reservations}, "{OVERRIDES}"'
        await conn.execute(text(f"DROP TABLE IF EXISTS {names}"))
    await engine.dispose()


async def put(engine: AsyncEngine, value: int, scope: str, scope_id: str = "") -> None:
    sql = (
        f'INSERT INTO "{OVERRIDES}" (key, scope, scope_id, value, updated_by, reason)'
        " VALUES ('exports.ceiling', :scope, :scope_id, CAST(:value AS jsonb), 'py', 'test')"
    )
    async with engine.begin() as conn:
        await conn.execute(
            text(sql), {"scope": scope, "scope_id": scope_id, "value": json.dumps(value)}
        )


async def reserve(engine: AsyncEngine, quotas: Quotas, cost: int) -> QuotaHeld | QuotaRefused:
    item = QuotaItem("exports.daily", "acc-1", cost=cost, scope={"group": "g1"})
    async with engine.begin() as conn:
        return await quota.reserve(conn, quotas, [item], owner="effect:1")


@pytest.mark.parametrize(
    ("global_cap", "group", "granted"),
    [(50, 20, 20), (50, 80, 50), (None, 150, 150)],
)
async def test_grants_the_least_valid_row_of_a_min_key_across_the_scopes_of_the_item(
    engine: AsyncEngine, global_cap: int | None, group: int, granted: int
) -> None:
    if global_cap is not None:
        await put(engine, global_cap, "global")
    await put(engine, group, "group", "g1")
    reader = ConfigReader(
        engine, ConfigRegistry([CEILING]), machine_id="m1", table=OVERRIDES, scopes=("group",)
    )
    await reader.refresh()
    settings = RatelimitSettings.model_validate(SETTINGS)
    clock = FakeClock("2026-05-01T12:00:00Z")
    quotas = Quotas(settings, read_config=scoped_read(reader), clock=clock, tables=TABLES)
    assert isinstance(await reserve(engine, quotas, granted), QuotaHeld)
    refused = await reserve(engine, quotas, 1)
    assert isinstance(refused, QuotaRefused)
    assert refused.policy == "exports.daily"
