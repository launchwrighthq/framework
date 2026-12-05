"""Soft delete, erasure and purge on a table of the snapshot, against Postgres."""

import uuid
from collections.abc import AsyncIterator
from datetime import UTC, datetime

import pytest
import sqlalchemy as sa
from launchwright.db import (
    create_engine,
    erase_rows,
    purge_soft_deleted,
    read_snapshot,
    restore,
    scoped,
    session,
    soft_delete,
)
from launchwright.db.services.tables import build_table
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncEngine

from ...support.soft_delete_snapshot import members_snapshot

TENANT = "0190f0f0-0000-7000-8000-0000000000a1"


@pytest.fixture
async def members(db_url: str) -> AsyncIterator[tuple[AsyncEngine, sa.Table]]:
    meta = sa.MetaData()
    snapshot = read_snapshot(members_snapshot(f"lwdb_members_{uuid.uuid4().hex[:12]}"))
    table = build_table(snapshot.tables[0], meta)
    engine = create_engine(db_url)
    async with engine.begin() as conn:
        await conn.run_sync(meta.create_all)
    yield engine, table
    async with engine.begin() as conn:
        await conn.run_sync(meta.drop_all)
    await engine.dispose()


async def test_hides_a_soft_deleted_row_and_reuses_its_email(
    members: tuple[AsyncEngine, sa.Table],
) -> None:
    engine, table = members
    async with session(engine) as s:
        q = scoped(s, table, TENANT)
        await q.insert(
            [{"email": "ann@example.com", "extra": {}}, {"email": "bob@example.com", "extra": {}}]
        )
        assert await soft_delete(s, table, table.c.email == "ann@example.com") == 1
        assert [r["email"] for r in await q.select()] == ["bob@example.com"]
        assert sorted(r["email"] for r in await q.with_deleted().select()) == [
            "ann@example.com",
            "bob@example.com",
        ]
        again = await q.insert({"email": "ann@example.com", "extra": {}})
        assert again[0]["deleted_at"] is None
        assert await restore(s, table, table.c.id == again[0]["id"]) == 0
        await s.commit()
    async with session(engine) as s:
        with pytest.raises(IntegrityError):
            await scoped(s, table, TENANT).insert({"email": "ann@example.com", "extra": {}})


async def test_erase_rows_wipes_one_user_and_purge_deletes_after_the_grace(
    members: tuple[AsyncEngine, sa.Table],
) -> None:
    engine, table = members
    at = datetime(2026, 5, 1, tzinfo=UTC)
    async with session(engine) as s:
        q = scoped(s, table, TENANT)
        await q.insert(
            [
                {"email": "ann@example.com", "phone": "+100", "extra": {"born": 1990}},
                {"email": "bob@example.com", "phone": "+200", "extra": {"born": 1980}},
            ]
        )
        assert await erase_rows(s, table, table.c.email == "ann@example.com", at=at) == 1
        rows = {r["phone"]: r for r in await q.with_deleted().select()}
        ann = rows[None]
        assert str(ann["email"]).startswith("erased:")
        assert ann["extra"] is None
        assert ann["deleted_at"] == at
        assert rows["+200"]["email"] == "bob@example.com"
        assert await purge_soft_deleted(s, table, datetime(2026, 4, 1, tzinfo=UTC)) == 0
        assert await purge_soft_deleted(s, table, datetime(2026, 6, 1, tzinfo=UTC)) == 1
        assert [r["email"] for r in await q.with_deleted().select()] == ["bob@example.com"]
