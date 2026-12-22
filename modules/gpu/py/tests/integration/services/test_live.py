"""The live source on the override rows of module ``config`` in the test Postgres."""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator

import pytest
import sqlalchemy as sa
from launchwright.config import ConfigReader
from launchwright.db import create_engine
from launchwright.gpu.placement import parse_plan
from launchwright.gpu.placement.services.resolve import FileLimits, resolve
from launchwright.gpu.services.live import ConfigLive, gpu_registry
from sqlalchemy.ext.asyncio import AsyncEngine

from ...support.groups import PLAN

IDLE = "gpu.group.chat.idle_seconds"
TABLES = (
    'create table "{name}" (key text, scope text, scope_id text default \'\', value jsonb, '
    "updated_by text, reason text, updated_at timestamptz default now(), "
    "primary key (key, scope, scope_id))",
    'create table "{name}_audit" (id bigserial primary key, key text, scope text, scope_id text, '
    "old_value jsonb, new_value jsonb, updated_by text, reason text, "
    "created_at timestamptz default now())",
)


@pytest.fixture
async def rows(db_url: str) -> AsyncIterator[tuple[AsyncEngine, str]]:
    """An engine and the name of an empty override table."""
    name = f"lwg_config_{uuid.uuid4().hex[:12]}"
    engine = create_engine(db_url)
    async with engine.begin() as conn:
        for table in TABLES:
            await conn.execute(sa.text(table.format(name=name)))
    yield engine, name
    async with engine.begin() as conn:
        await conn.execute(sa.text(f'drop table "{name}", "{name}_audit"'))
    await engine.dispose()


def reader(rows: tuple[AsyncEngine, str], environment: str) -> ConfigReader:
    engine, name = rows
    return ConfigReader(
        engine,
        gpu_registry(),
        machine_id="m1",
        table=name,
        audit_table=f"{name}_audit",
        environment=environment,
    )


async def idle(live: ConfigLive) -> float:
    found = resolve(parse_plan(PLAN), FileLimits(), await live.values())
    return found.plan.pools["chat"].idle_seconds


async def test_a_saved_value_applies_at_the_next_read_and_a_reset_removes_it(
    rows: tuple[AsyncEngine, str],
) -> None:
    live, person = ConfigLive(reader(rows, "one"), "one"), reader(rows, "one")
    before = await idle(live)
    await person.set(IDLE, 45, "op", "test", scope="environment")
    saved = await idle(live)
    await person.reset(IDLE, "op", "test", scope="environment")
    assert (before, saved, await idle(live)) == (300, 45, 300)


async def test_a_value_of_one_environment_never_reaches_another(
    rows: tuple[AsyncEngine, str],
) -> None:
    person = reader(rows, "one")
    await person.set(IDLE, 45, "op", "test", scope="environment", scope_id="one")
    await person.set("gpu.limit.max_gpus", 6, "op", "test")
    one, two = ConfigLive(reader(rows, "one"), "one"), ConfigLive(reader(rows, "two"), "two")
    assert await one.values() == {IDLE: 45, "gpu.limit.max_gpus": 6}
    assert await two.values() == {"gpu.limit.max_gpus": 6}


async def test_reads_the_rows_of_a_reader_that_another_task_refreshed(
    rows: tuple[AsyncEngine, str],
) -> None:
    shared = reader(rows, "one")
    await shared.set(IDLE, 45, "op", "test", scope="environment")
    await shared.refresh()
    assert await ConfigLive(shared, "one").values() == {IDLE: 45}
