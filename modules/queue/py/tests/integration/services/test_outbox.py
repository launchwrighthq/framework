"""The outbox on the worker database of lw test."""

import uuid
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta

import psycopg
import pytest
import sqlalchemy as sa
from launchwright.db import as_tenant, create_engine, current_tenant
from launchwright.kernel import EventBus, LaunchwrightError
from launchwright.queue import (
    ESCALATED,
    EventEnvelope,
    Outbox,
    OutboxEvent,
    PermanentJobError,
    write_outbox,
    write_outbox_sync,
)
from launchwright.queue.testing import outbox_table_sql
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Session
from sqlalchemy.pool import NullPool

from ...support.queue_tables import QueueTables, queue_tables

TENANT = "0190f0f0-0000-7000-8000-0000000000aa"


@pytest.fixture
def table(db_url: str) -> Iterator[str]:
    name = f"lwq_outbox_{uuid.uuid4().hex[:10]}"
    with psycopg.connect(db_url, autocommit=True) as conn:
        for statement in outbox_table_sql(name):
            conn.execute(statement.encode())
    yield name
    with psycopg.connect(db_url, autocommit=True) as conn:
        conn.execute(f'DROP TABLE IF EXISTS "{name}_deliveries", "{name}"'.encode())


async def test_delivers_an_event_only_after_its_transaction_commits(
    db_url: str, table: str
) -> None:
    seen: list[EventEnvelope] = []

    async def listen(e: EventEnvelope) -> None:
        seen.append(e)

    box = Outbox(db_url, table=table)
    box.on("media.render_done", listen)
    async with await psycopg.AsyncConnection.connect(db_url) as conn:
        async with conn.transaction():
            event = OutboxEvent("media.render_done", {"id": 7}, tenant_id=TENANT)
            event_id = await write_outbox(conn, event, table=table)
            assert await box.relay() == 0
        assert await box.relay() == 1
    assert [(e.id, e.name, e.tenant_id, e.payload) for e in seen] == [
        (event_id, "media.render_done", TENANT, {"id": 7})
    ]
    assert await box.relay() == 0


async def test_delivers_an_event_to_a_sync_listener(db_url: str, table: str) -> None:
    seen: list[str] = []
    box = Outbox(db_url, table=table)
    box.on("media.render_done", lambda e: seen.append(e.name))
    async with await psycopg.AsyncConnection.connect(db_url) as conn, conn.transaction():
        await write_outbox(conn, OutboxEvent("media.render_done"), table=table)
    await box.relay()
    with psycopg.connect(db_url) as conn:
        query = f'SELECT delivered_at IS NOT NULL, last_error FROM "{table}"'.encode()
        row = conn.execute(query).fetchone()
    assert (seen, row) == (["media.render_done"], (True, None))


async def test_rolls_the_event_back_with_its_transaction(db_url: str, table: str) -> None:
    engine = create_engine(db_url)
    box = Outbox(db_url, table=table)
    async with engine.connect() as conn:
        await write_outbox(conn, OutboxEvent("media.render_done"), table=table)
        await conn.rollback()
    await engine.dispose()
    assert await box.relay() == 0


async def test_writes_through_a_sync_sqlalchemy_session(db_url: str, table: str) -> None:
    engine = sa.create_engine(db_url.replace("postgresql://", "postgresql+psycopg://", 1))
    with engine.begin() as conn:
        write_outbox_sync(conn, OutboxEvent("media.render_done", {"n": 1}), table=table)
    engine.dispose()
    assert await Outbox(db_url, table=table).relay() == 1


@pytest.fixture
def tables(db_url: str) -> Iterator[QueueTables]:
    with queue_tables(db_url) as found:
        yield found


async def test_writes_equal_rows_through_the_sync_and_the_async_runner(
    tables: QueueTables,
) -> None:
    event = OutboxEvent("media.render_done", {"id": 7}, tenant_id=TENANT, ordering_key="v7")
    with Session(tables.sync_engine()) as session:
        write_outbox_sync(session, event, table=tables.outbox)
        session.commit()
    engine = create_engine(tables.url, poolclass=NullPool)
    async with AsyncSession(engine) as session:
        await write_outbox(session, event, table=tables.outbox)
        await session.commit()
    await engine.dispose()
    first, second = tables.rows(tables.outbox, order="occurred_at")
    assert first == second
    assert (first["name"], first["payload"], first["ordering_key"]) == (
        "media.render_done",
        {"id": 7},
        "v7",
    )


def test_leaves_no_event_after_a_rollback_of_a_sync_session(tables: QueueTables) -> None:
    with Session(tables.sync_engine()) as session:
        write_outbox_sync(session, OutboxEvent("media.render_done"), table=tables.outbox)
        session.rollback()
        session.commit()
    assert tables.rows(tables.outbox, order="occurred_at") == []


async def test_retries_a_failed_delivery_then_marks_a_permanent_one_dead(
    db_url: str, table: str
) -> None:
    calls = 0

    async def flaky(e: EventEnvelope) -> None:
        nonlocal calls
        calls += 1
        if calls == 1:
            raise RuntimeError("busy")
        raise PermanentJobError("bad event")

    box = Outbox(db_url, table=table)
    box.on("media.render_done", flaky)
    async with await psycopg.AsyncConnection.connect(db_url, autocommit=True) as conn:
        await write_outbox(conn, OutboxEvent("media.render_done"), table=table)
        assert await box.relay() == 1
        assert await box.relay() == 0
        await conn.execute(f'UPDATE "{table}" SET available_at = now()'.encode())
        assert await box.relay() == 1
        row = await (
            await conn.execute(f'SELECT attempts, dead_at, last_error FROM "{table}"'.encode())
        ).fetchone()
    assert row is not None
    assert (row[0], row[1] is not None, row[2]) == (2, True, "PermanentJobError: bad event")
    assert await box.prune(datetime.now(UTC) + timedelta(seconds=1)) == 1


@pytest.mark.parametrize(
    ("name", "code"),
    [("queue.dispatch", "queue.event.reserved"), ("Media.Done", "queue.outbox.name")],
)
async def test_refuses_a_reserved_or_bad_event_name(
    db_url: str, table: str, name: str, code: str
) -> None:
    async with await psycopg.AsyncConnection.connect(db_url, autocommit=True) as conn:
        with pytest.raises(LaunchwrightError) as info:
            await write_outbox(conn, OutboxEvent(name), table=table)
    assert info.value.code == code


async def test_carries_queue_effect_escalated_from_the_event_bus_and_no_other_queue_name(
    db_url: str, table: str
) -> None:
    seen: list[EventEnvelope] = []

    async def listen(e: EventEnvelope) -> None:
        seen.append(e)

    box = Outbox(db_url, table=table)
    box.on("queue.effect.escalated", listen)
    events = EventBus()
    events.set_transport(box.publish)
    await events.emit(ESCALATED, {"id": "e1", "checks": 1})
    with pytest.raises(LaunchwrightError) as info:
        await box.publish("queue.dispatch", {})
    assert (await box.relay(), info.value.code) == (1, "queue.event.reserved")
    assert [(e.name, e.tenant_id, e.payload) for e in seen] == [
        ("queue.effect.escalated", None, {"id": "e1", "checks": 1})
    ]


async def _due_now(db_url: str, table: str) -> None:
    async with await psycopg.AsyncConnection.connect(db_url, autocommit=True) as conn:
        await conn.execute(f'UPDATE "{table}" SET available_at = now()'.encode())


async def test_keeps_one_delivery_row_per_listener_and_reruns_only_the_failed_ones(
    db_url: str, table: str
) -> None:
    runs: list[str] = []
    fail = True

    async def mail(e: EventEnvelope) -> None:
        runs.append("mail")

    async def crm(e: EventEnvelope) -> None:
        runs.append("crm")
        if fail:
            raise RuntimeError("crm down")

    box = Outbox(db_url, table=table)
    box.on("shop.order_shipped", mail, listener="mail")
    box.on("shop.order_shipped", crm, listener="crm")
    deliveries = (
        "SELECT listener, attempts, last_error, delivered_at IS NOT NULL"
        f' FROM "{table}_deliveries" WHERE event_id = %s ORDER BY listener'
    )
    async with await psycopg.AsyncConnection.connect(db_url, autocommit=True) as conn:
        event_id = await write_outbox(conn, OutboxEvent("shop.order_shipped"), table=table)
        assert await box.relay() == 1
        rows = await (await conn.execute(deliveries.encode(), (event_id,))).fetchall()
        assert rows == [("crm", 1, "RuntimeError: crm down", False), ("mail", 1, None, True)]
        fail = False
        await _due_now(db_url, table)
        assert await box.relay() == 1
        assert runs == ["mail", "crm", "crm"]
        await conn.execute(f'DELETE FROM "{table}"'.encode())
        left = await (await conn.execute(f'SELECT 1 FROM "{table}_deliveries"'.encode())).fetchall()
    assert left == []


async def test_delivers_the_rows_of_one_ordering_key_one_at_a_time_in_order(
    db_url: str, table: str
) -> None:
    seen: list[str] = []
    fail = True

    async def listen(e: EventEnvelope) -> None:
        if e.payload["n"] == 1 and fail:
            raise RuntimeError("first entry fails once")
        seen.append(f"{e.payload['key']}:{e.payload['n']}")

    box = Outbox(db_url, table=table)
    box.on("ledger.entry_added", listen)
    rows = [("a", 1, "tenant:a"), ("a", 2, "tenant:a"), ("b", 2, "tenant:b"), ("none", 2, None)]
    async with await psycopg.AsyncConnection.connect(db_url, autocommit=True) as conn:
        for key, n, ordering in rows:
            event = OutboxEvent("ledger.entry_added", {"key": key, "n": n}, ordering_key=ordering)
            await write_outbox(conn, event, table=table)
    # The first row of key a fails, so its second row waits. The other rows go.
    assert await box.relay() == 3
    assert seen == ["b:2", "none:2"]
    fail = False
    await _due_now(db_url, table)
    assert await box.relay() == 1
    assert seen == ["b:2", "none:2", "a:1"]
    assert await box.relay() == 1
    assert seen == ["b:2", "none:2", "a:1", "a:2"]


async def test_lets_a_dead_row_of_an_ordering_key_free_the_rows_after_it(
    db_url: str, table: str
) -> None:
    seen: list[int] = []

    async def listen(e: EventEnvelope) -> None:
        if e.payload["n"] == 1:
            raise RuntimeError("never delivers")
        seen.append(e.payload["n"])

    box = Outbox(db_url, table=table, max_attempts=1)
    box.on("ledger.entry_added", listen)
    async with await psycopg.AsyncConnection.connect(db_url, autocommit=True) as conn:
        for n in (1, 2):
            event = OutboxEvent("ledger.entry_added", {"n": n}, ordering_key="k")
            await write_outbox(conn, event, table=table)
    assert await box.relay() == 1
    assert await box.relay() == 1
    assert seen == [2]


async def test_runs_each_listener_in_the_ambient_tenant_of_the_write(
    db_url: str, table: str
) -> None:
    box = Outbox(db_url, table=table)
    seen: list[tuple[str, str | None, str | None]] = []

    async def listen(e: EventEnvelope) -> None:
        seen.append(("async", e.tenant_id, current_tenant()))

    def listen_sync(e: EventEnvelope) -> None:
        seen.append(("sync", e.tenant_id, current_tenant()))

    box.on("media.render_done", listen)
    box.on("media.render_done", listen_sync)
    with as_tenant(TENANT):
        await box.publish("media.render_done", {})
    await box.publish("media.render_done", {})
    assert await box.relay() == 2
    assert seen == [
        ("async", TENANT, TENANT),
        ("sync", TENANT, TENANT),
        ("async", None, None),
        ("sync", None, None),
    ]
