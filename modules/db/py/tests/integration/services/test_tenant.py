"""scoped(session, table, tenant_id=None): the Python form of scopedQuery."""

import uuid

import pytest
import sqlalchemy as sa
from launchwright.db import as_tenant, create_engine, scoped, session
from launchwright.kernel import LaunchwrightError
from sqlalchemy.dialects import postgresql
from sqlalchemy.ext.asyncio import AsyncSession

T1 = "0190f0f0-0000-7000-8000-0000000000a1"
T2 = "0190f0f0-0000-7000-8000-0000000000a2"


def _tables(suffix: str) -> tuple[sa.MetaData, sa.Table, sa.Table]:
    meta = sa.MetaData()
    notes = sa.Table(
        f"lwdb_notes_{suffix}",
        meta,
        sa.Column("id", sa.Integer, primary_key=True, autoincrement=True),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=False), nullable=False),
        sa.Column("body", sa.Text, nullable=False),
    )
    countries = sa.Table(
        f"lwdb_countries_{suffix}",
        meta,
        sa.Column("code", sa.Text, primary_key=True),
    )
    return meta, notes, countries


def test_refuses_a_tenant_scoped_table_without_a_tenant() -> None:
    _, notes, countries = _tables("x")
    s = AsyncSession()
    with pytest.raises(LaunchwrightError) as missing:
        scoped(s, notes)
    assert missing.value.code == "db.tenant.missing"
    assert missing.value.context == {"table": notes.name}
    with pytest.raises(LaunchwrightError) as invalid:
        scoped(s, notes, "not-a-uuid")
    assert invalid.value.code == "db.tenant.invalid"
    # A table without tenant_id needs no tenant, and its filter is empty.
    plain = scoped(s, countries)
    assert str(plain.where().compile(compile_kwargs={"literal_binds": True})) == "true"


def test_filters_and_stamps_with_the_tenant() -> None:
    _, notes, _ = _tables("x")
    q = scoped(AsyncSession(), notes, T1)
    compiled = q.where(notes.c.body == "a").compile(dialect=postgresql.dialect())
    assert str(compiled) == (
        f"{notes.name}.tenant_id = %(tenant_id_1)s::UUID"
        f" AND {notes.name}.body = %(body_1)s::VARCHAR"
    )
    assert compiled.params == {"tenant_id_1": T1, "body_1": "a"}
    assert q.stamp({"body": "a"}) == {"body": "a", "tenant_id": T1}
    with pytest.raises(LaunchwrightError) as mismatch:
        q.stamp({"body": "a", "tenant_id": T2})
    assert mismatch.value.code == "db.tenant.mismatch"


def test_takes_the_ambient_tenant_when_the_caller_gives_none() -> None:
    _, notes, _ = _tables("x")
    s = AsyncSession()
    with as_tenant(T1):
        ambient, given = scoped(s, notes), scoped(s, notes, T2)
    # The query keeps the tenant that it was made with.
    assert [q.where().compile().params["tenant_id_1"] for q in (ambient, given)] == [T1, T2]


async def test_two_tenants_never_see_each_others_rows(db_url: str) -> None:
    meta, notes, _ = _tables(uuid.uuid4().hex[:12])
    engine = create_engine(db_url)
    try:
        async with engine.begin() as conn:
            await conn.run_sync(meta.create_all)
        async with session(engine) as s:
            one, two = scoped(s, notes, T1), scoped(s, notes, T2)
            inserted = await one.insert([{"body": "a"}, {"body": "b"}])
            assert [r["tenant_id"] for r in inserted] == [T1, T1]
            await two.insert({"body": "c"})
            assert sorted(r["body"] for r in await one.select()) == ["a", "b"]
            assert await two.count() == 1
            first = await two.first()
            assert first is not None
            assert first["body"] == "c"
            # Tenant two cannot change or delete the rows of tenant one.
            assert await two.update({"body": "x"}, notes.c.body == "a") == []
            assert await two.delete(notes.c.body == "b") == []
            changed = await one.update({"body": "a2"}, notes.c.body == "a")
            assert [r["body"] for r in changed] == ["a2"]
            with pytest.raises(LaunchwrightError) as moved:
                await one.update({"tenant_id": T2}, notes.c.body == "a2")
            assert moved.value.code == "db.tenant.mismatch"
            deleted = await one.delete(notes.c.body == "b")
            assert [r["body"] for r in deleted] == ["b"]
            assert await one.count() == 1
    finally:
        async with engine.begin() as conn:
            await conn.run_sync(meta.drop_all)
        await engine.dispose()
