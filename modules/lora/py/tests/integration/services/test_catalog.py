import asyncio
import uuid
from typing import Any

import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.lora import SYSTEM_TENANT_ID, LoraCatalog, LoraRegistration
from sqlalchemy import text as sa_text
from sqlalchemy import update

from ...support.pg import PgTable

T1 = "0190f0f0-0000-7000-8000-000000000001"
T2 = "0190f0f0-0000-7000-8000-000000000002"
SHA = "c" * 64


def row(**over: Any) -> LoraRegistration:
    values: dict[str, Any] = {
        "tenant_id": T1,
        "owner_kind": "tenant",
        "name": "style",
        "base_model": "flux-dev",
        "sha256": SHA,
        "size_bytes": 2048,
        "storage_key": f"{T1}/lora/{SHA}.safetensors",
        "created_by": "worker",
        "trigger_words": ["lwstyle"],
    }
    return LoraRegistration(**{**values, **over})


async def code_of(call: Any) -> str:
    with pytest.raises(LaunchwrightError) as caught:
        await call
    return caught.value.code


async def test_register_stores_pending_rows_with_the_next_version(pg_table: PgTable) -> None:
    catalog = LoraCatalog(pg_table.engine, pg_table.name)
    first = await catalog.register(row(trainer="musubi-tuner", meta={"steps": 40}))
    assert (first.tenant_id, first.owner_kind, first.owner_id, first.version) == (
        T1,
        "tenant",
        T1,
        1,
    )
    assert first.review_status == "pending"
    assert not first.approved
    assert first.trigger_words == ("lwstyle",)
    assert first.meta == {"steps": 40}
    assert uuid.UUID(first.id).version == 7
    assert (await catalog.register(row())).version == 2
    user = await catalog.register(row(owner_kind="user", owner_id="u1"))
    assert (user.owner_id, user.version) == ("u1", 1)
    system = await catalog.register(row(owner_kind="system", tenant_id=T2))
    assert (system.tenant_id, system.owner_id, system.is_system) == (
        SYSTEM_TENANT_ID,
        "system",
        True,
    )


async def test_parallel_registers_get_their_own_versions(pg_table: PgTable) -> None:
    catalog = LoraCatalog(pg_table.engine, pg_table.name)
    rows = await asyncio.gather(*(catalog.register(row()) for _ in range(3)))
    assert sorted(r.version for r in rows) == [1, 2, 3]


async def test_register_refuses_a_taken_version_and_a_bad_row(pg_table: PgTable) -> None:
    catalog = LoraCatalog(pg_table.engine, pg_table.name)
    await catalog.register(row(version=2))
    assert await code_of(catalog.register(row(version=2))) == "lora.version.exists"
    for bad in (
        {"name": "Bad"},
        {"base_model": "Flux Dev"},
        {"sha256": "x"},
        {"size_bytes": 0},
        {"storage_key": ""},
        {"version": 0},
        {"trigger_words": [""]},
        {"owner_kind": "robot"},
        {"owner_kind": "user"},
    ):
        assert await code_of(catalog.register(row(**bad))) == "lora.register.invalid", bad
    assert await code_of(catalog.register(row(tenant_id="t1"))) == "lora.tenant.invalid"


async def test_list_and_get_give_the_tenant_rows_and_the_system_rows(pg_table: PgTable) -> None:
    catalog = LoraCatalog(pg_table.engine, pg_table.name, max_limit=10)
    system = await catalog.register(row(owner_kind="system", name="sys"))
    mine = await catalog.register(row(name="mine", base_model="sdxl"))
    theirs = await catalog.register(row(tenant_id=T2, name="theirs"))
    async with pg_table.engine.begin() as conn:
        table = catalog.table
        await conn.execute(
            update(table).where(table.c.id == system.id).values(review_status="approved")
        )
        await conn.execute(
            update(table)
            .where(table.c.id == mine.id)
            .values(created_at=sa_text("now() - interval '1 day'"))
        )

    assert [r.name for r in await catalog.list(T1)] == ["sys", "mine"]
    assert [r.name for r in await catalog.list(T2)] == ["theirs", "sys"]
    assert [r.name for r in await catalog.list(T1, include_system=False)] == ["mine"]
    assert [r.name for r in await catalog.list(T1, base_model="sdxl")] == ["mine"]
    assert [r.name for r in await catalog.list(T1, owner_kind="system")] == ["sys"]
    assert [r.name for r in await catalog.list(T1, limit=1, offset=1)] == ["mine"]
    assert [r.name for r in await catalog.usable(T1, "flux-dev")] == ["sys"]
    assert (await catalog.get(T1, system.id)) is not None
    assert await catalog.get(T1, theirs.id) is None
    assert await catalog.get(T1, "nope") is None
    assert await code_of(catalog.list(T1, limit=11)) == "db.page.invalid"
    assert await code_of(catalog.list(T1, offset=-1)) == "lora.list.offset"
    assert await code_of(catalog.list(T1, review_status="maybe")) == "lora.list.status"  # type: ignore[arg-type]
