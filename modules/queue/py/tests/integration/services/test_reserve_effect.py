"""The effect intent writer: both runners write equal ``reserved`` rows in the
caller's transaction, a pair keeps its first row, and a rollback leaves no row."""

from __future__ import annotations

from collections.abc import Iterator

import pytest
from launchwright.db import create_engine
from launchwright.queue import enqueue_sync, reserve_effect, reserve_effect_sync
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Session
from sqlalchemy.pool import NullPool

from ...support.queue_tables import QueueTables, queue_tables

JOB = "0190f0f0-0000-7000-8000-0000000000bb"


@pytest.fixture
def tables(db_url: str) -> Iterator[QueueTables]:
    with queue_tables(db_url) as found:
        yield found


async def test_writes_equal_intents_through_the_sync_and_the_async_runner(
    tables: QueueTables,
) -> None:
    options = {"policy": "manual", "payload": {"title": "hi"}, "table": tables.effects}
    with Session(tables.sync_engine()) as session:
        reserve_effect_sync(session, "report.push", "k1", job_id=JOB, **options)
        session.commit()
    engine = create_engine(tables.url, poolclass=NullPool)
    async with AsyncSession(engine) as session:
        await reserve_effect(session, "report.push", "k2", job_id=JOB, **options)
        await session.commit()
    await engine.dispose()
    first, second = tables.rows(tables.effects)
    assert {**first, "key": "k2"} == second
    assert (first["state"], first["policy"], first["payload"]) == (
        "reserved",
        "manual",
        {"title": "hi"},
    )


def test_keeps_the_first_row_of_a_pair_and_commits_with_the_job(tables: QueueTables) -> None:
    with Session(tables.sync_engine()) as session:
        job_id = enqueue_sync(session, "report.send", {}, table=tables.jobs)
        first = reserve_effect_sync(
            session, "report.push", "k3", job_id=job_id, table=tables.effects
        )
        again = reserve_effect_sync(
            session, "report.push", "k3", job_id=job_id, table=tables.effects
        )
        session.commit()
    counts = (len(tables.rows(tables.effects)), len(tables.rows(tables.jobs)))
    assert (again, counts) == (first, (1, 1))


def test_leaves_no_intent_and_no_job_after_a_rollback(tables: QueueTables) -> None:
    with Session(tables.sync_engine()) as session:
        job_id = enqueue_sync(session, "report.send", {}, table=tables.jobs)
        reserve_effect_sync(session, "report.push", "k4", job_id=job_id, table=tables.effects)
        session.rollback()
    assert (tables.rows(tables.effects), tables.rows(tables.jobs)) == ([], [])
