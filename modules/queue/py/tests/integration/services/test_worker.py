"""The tenant of a job row reaches ``scoped()`` in the handler, on the worker database."""

from __future__ import annotations

import asyncio
import uuid
from collections.abc import AsyncIterator, Iterator
from typing import Any

import pytest
import sqlalchemy as sa
from launchwright.db import as_tenant, create_engine, current_tenant, scoped, session
from launchwright.queue import JobContext, PostgresQueueDriver, Worker, WorkerOptions, job
from sqlalchemy.dialects import postgresql
from sqlalchemy.ext.asyncio import AsyncEngine
from sqlalchemy.pool import NullPool

from ...support.queue_tables import QueueTables, queue_tables

T1 = "0190f0f0-0000-7000-8000-0000000000a1"
T2 = "0190f0f0-0000-7000-8000-0000000000a2"


@pytest.fixture
def tables(db_url: str) -> Iterator[QueueTables]:
    with queue_tables(db_url) as found:
        yield found


@pytest.fixture
async def engine(db_url: str) -> AsyncIterator[AsyncEngine]:
    made = create_engine(db_url, poolclass=NullPool)
    yield made
    await made.dispose()


@pytest.fixture
async def notes(engine: AsyncEngine) -> AsyncIterator[sa.Table]:
    meta = sa.MetaData()
    table = sa.Table(
        f"lwq_notes_{uuid.uuid4().hex[:12]}",
        meta,
        sa.Column("id", sa.Integer, primary_key=True, autoincrement=True),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=False), nullable=False),
        sa.Column("body", sa.Text, nullable=False),
    )
    async with engine.begin() as conn:
        await conn.run_sync(meta.create_all)
    yield table
    async with engine.begin() as conn:
        await conn.run_sync(meta.drop_all)


async def test_runs_parallel_jobs_of_two_tenants_on_their_own_rows(
    tables: QueueTables, engine: AsyncEngine, notes: sa.Table
) -> None:
    both_wrote = asyncio.Barrier(2)
    read: dict[str | None, list[str]] = {}

    @job("note.add")
    async def add(p: dict[str, Any], ctx: JobContext) -> None:
        async with session(engine) as s:
            await scoped(s, notes).insert({"body": p["body"]})
        await both_wrote.wait()
        async with session(engine) as s:
            read[current_tenant()] = [r["body"] for r in await scoped(s, notes).select()]

    driver = PostgresQueueDriver(tables.config)
    for tenant_id, body in ((T1, "one"), (T2, "two")):
        with as_tenant(tenant_id):
            await driver.enqueue("note.add", {"body": body}, tenant_id=None)
    assert await Worker(driver, [add], WorkerOptions(concurrency=2)).run_once() == 2
    assert read == {T1: ["one"], T2: ["two"]}


async def test_fails_a_system_job_that_reads_a_tenant_table(
    tables: QueueTables, engine: AsyncEngine, notes: sa.Table
) -> None:
    @job("note.count")
    async def count(p: dict[str, Any], ctx: JobContext) -> None:
        async with session(engine) as s:
            await scoped(s, notes).count()

    driver = PostgresQueueDriver(tables.config)
    job_id = await driver.enqueue("note.count", {}, tenant_id=None)
    # The tenant of the code that runs the worker never reaches a system job.
    with as_tenant(T1):
        await Worker(driver, [count]).run_once()
    row = await driver.state(job_id)
    assert row is not None
    assert f"No tenant for table {notes.name}." in str(row["last_error"])
