"""The Python read side on Postgres: text search, order, keyset pages and the CSV export."""

import re
import uuid
from collections.abc import AsyncIterator, Iterator
from typing import Any

import pytest
import sqlalchemy as sa
from launchwright.audit import (
    CSV_HEADER,
    SYSTEM_TENANT_ID,
    Actor,
    AuditEntry,
    AuditLog,
    AuditQuery,
    audit_table,
    export_csv_sync,
    query_sync,
    record_sync,
)
from launchwright.audit.services.query import Order, count_sync
from launchwright.db import async_url, create_engine
from launchwright.testing import FakeClock
from sqlalchemy.ext.asyncio import AsyncEngine
from sqlalchemy.orm import Session
from sqlalchemy.pool import NullPool

TENANT = "0190f0f0-0000-7000-8000-000000000001"
ANN = Actor(user_id="user-ann", tenant_id=TENANT, via="session")


@pytest.fixture
def engine(db_url: str) -> Iterator[sa.Engine]:
    engine = sa.create_engine(async_url(db_url), poolclass=NullPool)
    yield engine
    engine.dispose()


@pytest.fixture
async def async_engine(db_url: str) -> AsyncIterator[AsyncEngine]:
    engine = create_engine(db_url, poolclass=NullPool)
    yield engine
    await engine.dispose()


@pytest.fixture
def table(engine: sa.Engine) -> Iterator[sa.Table]:
    """An empty audit table under a unique name. Dropped after the test."""
    t = audit_table(f"lwaudit_q_{uuid.uuid4().hex[:12]}")
    t.create(engine)
    yield t
    t.drop(engine)


def write(
    engine: sa.Engine,
    table: sa.Table,
    clock: FakeClock,
    entries: list[AuditEntry],
    actor: Actor = ANN,
) -> None:
    """Writes each entry one second after the one before it."""
    with Session(engine) as s:
        for entry in entries:
            clock.step(1)
            record_sync(s, entry, actor=actor, table=table, clock=clock)
        s.commit()


def entry(entity_id: str, **changes: Any) -> AuditEntry:
    fields: dict[str, Any] = {
        "action": "notes.publish",
        "entity": "note",
        "entity_id": entity_id,
        "tenant_id": TENANT,
        **changes,
    }
    return AuditEntry(**fields)


def test_query_finds_q_in_the_documented_columns_in_any_case(
    clock: FakeClock, engine: sa.Engine, table: sa.Table
) -> None:
    write(
        engine,
        table,
        clock,
        [
            entry("by-action", action="Invoices.Refund"),
            entry("by-entity", entity="invoice-line"),
            entry("invoice-9"),
            entry("by-reason", reason="wrong INVOICE total"),
            entry("none", meta={"invoice": 1}),
            entry("50%_off"),
        ],
    )
    write(engine, table, clock, [entry("by-actor")], Actor(user_id="svc-Invoice", tenant_id=TENANT))
    with Session(engine) as s:
        found = query_sync(s, AuditQuery(tenant_id=TENANT, q="invoice", limit=10), table=table)
        wild = query_sync(s, AuditQuery(tenant_id=TENANT, q="%_", limit=10), table=table)
    assert sorted(r.entity_id for r in found.rows) == [
        "by-action",
        "by-actor",
        "by-entity",
        "by-reason",
        "invoice-9",
    ]
    assert [r.entity_id for r in wild.rows] == ["50%_off"]


def test_query_pages_in_both_orders_without_a_gap_or_a_repeat(
    clock: FakeClock, engine: sa.Engine, table: sa.Table
) -> None:
    write(engine, table, clock, [entry(f"e{i}") for i in range(5)])
    cases: list[tuple[Order, list[str]]] = [
        ("asc", ["e0", "e1", "e2", "e3", "e4"]),
        ("desc", ["e4", "e3", "e2", "e1", "e0"]),
    ]
    for order, expected in cases:
        seen: list[str] = []
        cursor: str | None = None
        with Session(engine) as s:
            while True:
                f = AuditQuery(tenant_id=TENANT, limit=2, order=order, cursor=cursor)
                page = query_sync(s, f, table=table)
                seen.extend(r.entity_id for r in page.rows)
                cursor = page.next_cursor
                if cursor is None:
                    break
        assert seen == expected


def test_export_csv_writes_the_matches_and_records_the_export_row(
    clock: FakeClock, engine: sa.Engine, table: sa.Table
) -> None:
    write(
        engine,
        table,
        clock,
        [
            entry("first", reason="=refund", ip="10.0.0.1"),
            entry("second", reason="Refund"),
            entry("other"),
        ],
    )
    with Session(engine) as s:
        csv = export_csv_sync(
            s,
            AuditQuery(tenant_id=TENANT, q="refund", order="asc"),
            actor=ANN,
            ip="10.0.0.2",
            table=table,
            clock=clock,
        )
        s.commit()
    lines = csv.split("\r\n")
    assert lines[0] == ",".join(CSV_HEADER)
    assert len(lines) == 4
    assert ",notes.publish,note,first,'=refund,10.0.0.1,,," in lines[1]
    assert re.match(r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z,user-ann,,session,", lines[1])
    with Session(engine) as s:
        page = query_sync(s, AuditQuery(tenant_id=TENANT, action="audit.export"), table=table)
    assert [(r.entity, r.entity_id, r.ip, r.meta) for r in page.rows] == [
        ("audit", "csv", "10.0.0.2", {"q": "refund", "order": "asc", "rows": 2})
    ]


async def test_the_audit_log_writes_and_reads_a_system_row(
    clock: FakeClock, async_engine: AsyncEngine, table: sa.Table
) -> None:
    log = AuditLog(async_engine, table.name, clock=clock)
    row_id = await log.record(
        actor=Actor.system("nightly-sync"),
        action="jobs.sweep",
        entity="job",
        entity_id="sweep",
        before=None,
        after={"removed": 3},
        tenant_id=SYSTEM_TENANT_ID,
    )
    page = await log.query(AuditQuery(tenant_id=SYSTEM_TENANT_ID))
    assert [(r.id, r.tenant_id, r.actor_id, r.via) for r in page.rows] == [
        (row_id, SYSTEM_TENANT_ID, "system:nightly-sync", "system")
    ]
    csv = await log.export_csv(AuditQuery(tenant_id=SYSTEM_TENANT_ID))
    assert '"{""removed"":3}"' in csv


def test_query_gives_rows_21_to_30_by_actor_for_offset_20(
    clock: FakeClock, engine: sa.Engine, table: sa.Table
) -> None:
    actors = [f"actor-{i:02d}" for i in range(30)]
    for i in sorted(range(30), key=lambda i: (i * 7) % 30):
        write(engine, table, clock, [entry(actors[i])], Actor(user_id=actors[i], tenant_id=TENANT))
    with Session(engine) as s:
        page = query_sync(
            s, AuditQuery(tenant_id=TENANT, offset=20, limit=10, order="actor"), table=table
        )
        top = query_sync(s, AuditQuery(tenant_id=TENANT, limit=3, order="-actor"), table=table)
    assert [r.actor_id for r in page.rows] == actors[20:30]
    assert [r.actor_id for r in top.rows] == ["actor-29", "actor-28", "actor-27"]


def test_query_pages_by_action_with_the_cursor_without_a_gap_or_a_repeat(
    clock: FakeClock, engine: sa.Engine, table: sa.Table
) -> None:
    write(engine, table, clock, [entry(f"e{i}", action=f"act.{i % 3}") for i in range(7)])
    seen: list[str] = []
    cursor: str | None = None
    with Session(engine) as s:
        while True:
            f = AuditQuery(tenant_id=TENANT, limit=2, order="-action", cursor=cursor)
            page = query_sync(s, f, table=table)
            seen.extend(r.entity_id or "" for r in page.rows)
            cursor = page.next_cursor
            if cursor is None:
                break
    assert seen == ["e5", "e2", "e4", "e1", "e6", "e3", "e0"]


async def test_distinct_lists_each_value_of_a_filter_field_once(
    clock: FakeClock, engine: sa.Engine, async_engine: AsyncEngine, table: sa.Table
) -> None:
    other = "0190f0f0-0000-7000-8000-000000000002"
    bob = Actor(user_id="Bob", tenant_id=TENANT)
    write(engine, table, clock, [entry("1", action="b.two")], bob)
    write(
        engine,
        table,
        clock,
        [
            entry("2", action="a.one"),
            entry("3", action="a.one", entity="user"),
            entry("4", action="jobs.sweep", entity=None),
            entry("5", action="c.other", tenant_id=other),
        ],
    )
    log = AuditLog(async_engine, table.name, clock=clock)
    assert await log.distinct("action", tenant_id=TENANT) == ["a.one", "b.two", "jobs.sweep"]
    assert await log.distinct("actor", tenant_id=TENANT) == ["Bob", "user-ann"]
    assert await log.distinct("entity", tenant_id=TENANT) == ["note", "user"]
    assert await log.distinct("action", tenant_id=TENANT, q="ONE") == ["a.one"]
    assert await log.distinct("action", tenant_id=TENANT, limit=2) == ["a.one", "b.two"]
    assert await log.distinct("tenant_id", tenant_id=None) == [TENANT, other]
    with Session(engine) as s:
        assert log.distinct_sync(s, "actor", tenant_id=TENANT, q="bo") == ["Bob"]


def test_query_pages_by_entity_with_no_entity_first_without_a_gap_or_a_repeat(
    clock: FakeClock, engine: sa.Engine, table: sa.Table
) -> None:
    kinds = [None, "kind.1", "kind.2"]
    write(engine, table, clock, [entry(f"e{i}", entity=kinds[i % 3]) for i in range(7)])
    seen: list[str] = []
    cursor: str | None = None
    with Session(engine) as s:
        while True:
            f = AuditQuery(tenant_id=TENANT, limit=2, order="entity", cursor=cursor)
            page = query_sync(s, f, table=table)
            seen.extend(r.entity_id or "" for r in page.rows)
            cursor = page.next_cursor
            if cursor is None:
                break
    assert seen == ["e0", "e3", "e6", "e1", "e4", "e2", "e5"]


def test_count_counts_the_rows_that_match_the_filters(
    clock: FakeClock, engine: sa.Engine, table: sa.Table
) -> None:
    write(engine, table, clock, [entry("e1"), entry("e2", action="b.two"), entry("e3")])
    with Session(engine) as s:
        every = count_sync(s, AuditQuery(tenant_id=TENANT), table=table)
        published = count_sync(s, AuditQuery(tenant_id=TENANT, action="notes.publish"), table=table)
    assert (every, published) == (3, 2)
