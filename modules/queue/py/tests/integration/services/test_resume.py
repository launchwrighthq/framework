"""The resume writer: both runners wake the waiting jobs in the caller's
transaction, record an early event, and a rollback leaves everything as it was."""

from __future__ import annotations

from collections.abc import Iterator

import pytest
from launchwright.db import create_engine
from launchwright.queue import PostgresQueueDriver, Wake, resume, resume_sync
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Session
from sqlalchemy.pool import NullPool

from ...support.queue_tables import QueueTables, queue_tables


@pytest.fixture
def tables(db_url: str) -> Iterator[QueueTables]:
    with queue_tables(db_url) as found:
        yield found


async def waiting(driver: PostgresQueueDriver, event: str) -> str:
    """A job of kind ``render.<event>`` that waits for ``event``."""
    kind = f"render.{event}"
    job_id = await driver.enqueue(kind, {}, tenant_id=None)
    [job] = await driver.claim([kind], "w1", 5_000, 1)
    await driver.suspend(job.id, event)
    return job_id


async def test_wakes_equal_rows_through_the_sync_and_the_async_runner(
    tables: QueueTables,
) -> None:
    driver = PostgresQueueDriver(tables.config)
    names = {"table": tables.jobs, "inbound_table": tables.inbound}
    wakes: list[Wake] = []
    first = await waiting(driver, "e1")
    with Session(tables.sync_engine()) as session:
        assert resume_sync(session, "e1", wake=wakes.append, **names) == 1
        session.commit()
    second = await waiting(driver, "e2")
    engine = create_engine(tables.url, poolclass=NullPool)
    async with AsyncSession(engine) as session:
        assert await resume(session, "e2", wake=wakes.append, **names) == 1
        await session.commit()
    await engine.dispose()
    rows = [{**r, "kind": None} for r in tables.rows(tables.jobs)]
    assert rows[0] == rows[1]
    assert (rows[0]["state"], rows[0]["generation"]) == ("queued", 1)
    assert wakes == [Wake("render.e1", first, 1), Wake("render.e2", second, 1)]


async def test_leaves_the_job_waiting_and_records_no_event_after_a_rollback(
    tables: QueueTables,
) -> None:
    driver = PostgresQueueDriver(tables.config)
    wakes: list[Wake] = []
    await waiting(driver, "e3")
    inbound = tables.inbound
    with Session(tables.sync_engine()) as session:
        resume_sync(session, "e3", wake=wakes.append, table=tables.jobs, inbound_table=inbound)
        resume_sync(session, "e4", table=tables.jobs, inbound_table=inbound)
        session.rollback()
    [row] = tables.rows(tables.jobs)
    assert (row["state"], tables.rows(tables.inbound, "received_at"), wakes) == ("waiting", [], [])


def test_records_an_event_that_no_job_waits_for(tables: QueueTables) -> None:
    with Session(tables.sync_engine()) as session:
        assert resume_sync(session, "early", table=tables.jobs, inbound_table=tables.inbound) == 0
        session.commit()
    [record] = tables.rows(tables.inbound, "received_at")
    assert (record["source"], record["external_id"]) == ("queue.resume", "early")
