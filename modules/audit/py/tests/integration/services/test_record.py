"""The builder and the two runners of the audit row on the caller's transaction."""

import uuid
from collections.abc import AsyncIterator, Iterator
from typing import Any

import pytest
import sqlalchemy as sa
from launchwright.audit import (
    SYSTEM_TENANT_ID,
    Actor,
    AuditEntry,
    AuditLog,
    AuditQuery,
    audit_table,
    record,
    record_sync,
)
from launchwright.db import async_url, create_engine
from launchwright.testing import FakeClock
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession
from sqlalchemy.orm import Session
from sqlalchemy.pool import NullPool

TENANT = "0190f0f0-0000-7000-8000-000000000001"
BOB = Actor(user_id="user-bob", tenant_id=TENANT, via="api-key", impersonator_id="user-admin")
ENTRY = AuditEntry(
    action="notes.update",
    entity="note",
    entity_id="c1",
    tenant_id=TENANT,
    before={"name": "A", "token": "t1", "same": 1},
    after={"name": "B", "token": "t2", "same": 1},
    meta={"phone": "+1", "ip": "10.0.0.1"},
    reason="rename",
    ip="203.0.113.9",
)


@pytest.fixture
def sync_engine(db_url: str) -> Iterator[sa.Engine]:
    engine = sa.create_engine(async_url(db_url), poolclass=NullPool)
    yield engine
    engine.dispose()


@pytest.fixture
async def async_engine(db_url: str) -> AsyncIterator[AsyncEngine]:
    engine = create_engine(db_url, poolclass=NullPool)
    yield engine
    await engine.dispose()


@pytest.fixture
def table(sync_engine: sa.Engine) -> Iterator[sa.Table]:
    """An empty audit table under a unique name. Dropped after the test."""
    t = audit_table(f"lwaudit_py_{uuid.uuid4().hex[:12]}")
    t.create(sync_engine)
    yield t
    t.drop(sync_engine)


def rows(engine: sa.Engine, table: sa.Table) -> list[dict[str, Any]]:
    with engine.connect() as conn:
        return [dict(r) for r in conn.execute(sa.select(table).order_by(table.c.id)).mappings()]


def without_id(row: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in row.items() if k != "id"}


async def test_the_sync_and_the_async_runner_write_equal_rows(
    clock: FakeClock, sync_engine: sa.Engine, async_engine: AsyncEngine, table: sa.Table
) -> None:
    with Session(sync_engine) as s:
        sync_id = record_sync(s, ENTRY, actor=BOB, table=table, redact_keys=["phone"], clock=clock)
        s.commit()
    async with AsyncSession(async_engine) as s:
        async_id = await record(
            s, ENTRY, actor=BOB, table=table, redact_keys=["phone"], clock=clock
        )
        await s.commit()
    first, second = rows(sync_engine, table)
    assert [first["id"], second["id"]] == sorted([sync_id, async_id])
    assert without_id(first) == without_id(second)
    assert first["at"] == clock.now()
    assert first["meta"] == {"phone": "[redacted]", "ip": "10.0.0.1"}
    assert uuid.UUID(sync_id).version == 7


async def test_a_caller_rollback_leaves_no_row_for_either_runner(
    clock: FakeClock, sync_engine: sa.Engine, async_engine: AsyncEngine, table: sa.Table
) -> None:
    with Session(sync_engine) as s:
        record_sync(s, ENTRY, actor=BOB, table=table, clock=clock)
        s.rollback()
    async with AsyncSession(async_engine) as s:
        await record(s, ENTRY, actor=BOB, table=table, clock=clock)
        await s.rollback()
    assert rows(sync_engine, table) == []


async def test_a_runner_on_a_connection_commits_with_the_caller(
    clock: FakeClock, sync_engine: sa.Engine, table: sa.Table
) -> None:
    with sync_engine.connect() as conn:
        row_id = record_sync(conn, ENTRY, actor=BOB, table=table, clock=clock)
        assert rows(sync_engine, table) == []
        conn.commit()
    assert [r["id"] for r in rows(sync_engine, table)] == [row_id]


async def test_a_row_without_an_entity_stores_null_and_reads_back(
    clock: FakeClock, sync_engine: sa.Engine, async_engine: AsyncEngine, table: sa.Table
) -> None:
    sweep = AuditEntry(action="jobs.sweep", tenant_id=SYSTEM_TENANT_ID, after={"removed": 3})
    with Session(sync_engine) as s:
        sweeper = Actor.system("sweeper")
        sync_id = record_sync(s, sweep, actor=sweeper, table=table, clock=clock)
        s.commit()
    log = AuditLog(async_engine, table.name, clock=clock)
    async_id = await log.record(
        actor=Actor.system("sweeper"),
        action="jobs.sweep",
        before=None,
        after={"removed": 4},
        tenant_id=SYSTEM_TENANT_ID,
    )
    page = await log.query(AuditQuery(tenant_id=SYSTEM_TENANT_ID, order="asc"))
    assert sorted((r.id, r.entity, r.entity_id) for r in page.rows) == sorted(
        [(sync_id, None, None), (async_id, None, None)]
    )
