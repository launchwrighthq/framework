"""The enqueue writer: the sync and the async runner write equal rows in the
caller's transaction, and a rollback leaves no row and no wake."""

from __future__ import annotations

import uuid
from collections.abc import Iterator

import psycopg
import pytest
from launchwright.db import as_tenant, create_engine
from launchwright.kernel import LaunchwrightError
from launchwright.queue import Wake, build_enqueue, enqueue, enqueue_sync
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Session
from sqlalchemy.pool import NullPool

from ...support.queue_tables import QueueTables, queue_tables

TENANT = "0190f0f0-0000-7000-8000-0000000000aa"


@pytest.fixture
def tables(db_url: str) -> Iterator[QueueTables]:
    with queue_tables(db_url) as found:
        yield found


async def test_writes_equal_rows_through_the_sync_and_the_async_runner(
    tables: QueueTables,
) -> None:
    wakes: list[Wake] = []
    options = {"tenant_id": TENANT, "priority": 3, "max_attempts": 2, "table": tables.jobs}
    with Session(tables.sync_engine()) as session:
        sync_id = enqueue_sync(session, "mail.send", {"to": "a"}, wake=wakes.append, **options)
        assert wakes == []
        session.commit()
    engine = create_engine(tables.url, poolclass=NullPool)
    async with AsyncSession(engine) as session:
        async_id = await enqueue(session, "mail.send", {"to": "a"}, wake=wakes.append, **options)
        await session.commit()
    await engine.dispose()
    first, second = tables.rows(tables.jobs)
    assert first == second
    assert wakes == [Wake("mail.send", sync_id, 0), Wake("mail.send", async_id, 0)]


async def test_leaves_no_row_and_no_wake_after_a_rollback(tables: QueueTables) -> None:
    wakes: list[Wake] = []
    with Session(tables.sync_engine()) as session:
        enqueue_sync(session, "mail.send", {}, wake=wakes.append, table=tables.jobs)
        session.rollback()
        session.commit()
    engine = create_engine(tables.url, poolclass=NullPool)
    async with AsyncSession(engine) as session:
        await enqueue(session, "mail.send", {}, wake=wakes.append, table=tables.jobs)
        await session.rollback()
    await engine.dispose()
    assert (tables.rows(tables.jobs), wakes) == ([], [])


def test_returns_the_live_job_of_a_dedupe_key_and_wakes_nobody(tables: QueueTables) -> None:
    wakes: list[Wake] = []
    with Session(tables.sync_engine()) as session:
        first = enqueue_sync(
            session, "mail.send", {}, dedupe_key="d1", wake=wakes.append, table=tables.jobs
        )
        again = enqueue_sync(
            session, "mail.send", {}, dedupe_key="d1", wake=wakes.append, table=tables.jobs
        )
        session.commit()
    assert (again, len(tables.rows(tables.jobs))) == (first, 1)
    assert wakes == [Wake("mail.send", first, 0)]


def test_returns_the_paused_job_of_a_dedupe_key(tables: QueueTables) -> None:
    with Session(tables.sync_engine()) as session:
        first = enqueue_sync(session, "mail.send", {}, dedupe_key="d1", table=tables.jobs)
        session.commit()
    with psycopg.connect(tables.url, autocommit=True) as conn:
        conn.execute(
            f"UPDATE \"{tables.jobs}\" SET state = 'paused', paused_from = 'queued'".encode()
        )
    with Session(tables.sync_engine()) as session:
        again = enqueue_sync(session, "mail.send", {}, dedupe_key="d1", table=tables.jobs)
        session.commit()
    assert (again, len(tables.rows(tables.jobs))) == (first, 1)


def test_keeps_a_caller_job_id_and_an_affinity(tables: QueueTables) -> None:
    chosen = str(uuid.uuid4())
    options = {"table": tables.jobs, "id": chosen, "affinity": "host-1"}
    with Session(tables.sync_engine()) as session:
        first = enqueue_sync(session, "mail.send", {"to": "a"}, **options)
        second = enqueue_sync(session, "mail.send", {"to": "b"}, **options)
        session.commit()
    [row] = tables.rows(tables.jobs)
    assert (first, second, row["payload"], row["affinity"]) == (
        chosen,
        chosen,
        {"to": "a"},
        "host-1",
    )


def test_refuses_a_caller_job_id_that_is_not_a_uuid(tables: QueueTables) -> None:
    with pytest.raises(LaunchwrightError) as caught:
        build_enqueue("mail.send", {}, table=tables.jobs, id="job-1")
    assert caught.value.code == "queue.enqueue.invalid"


async def test_stores_the_ambient_tenant_through_both_runners(tables: QueueTables) -> None:
    with as_tenant(TENANT), Session(tables.sync_engine()) as sync_session:
        enqueue_sync(sync_session, "mail.send", {}, table=tables.jobs)
        sync_session.commit()
    engine = create_engine(tables.url, poolclass=NullPool)
    async with AsyncSession(engine) as session:
        with as_tenant(TENANT):
            await enqueue(session, "mail.send", {}, table=tables.jobs)
            with as_tenant(None):
                await enqueue(session, "mail.send", {}, table=tables.jobs)
        await session.commit()
    await engine.dispose()
    found = sorted(str(row["tenant_id"]) for row in tables.rows(tables.jobs))
    assert found == [TENANT, TENANT, "None"]
