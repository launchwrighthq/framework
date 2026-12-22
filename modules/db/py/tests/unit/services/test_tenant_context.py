"""The ambient tenant of Python: ``as_tenant``, ``current_tenant`` and ``require_tenant``."""

import asyncio

import pytest
from launchwright.db import as_tenant, current_tenant, require_tenant
from launchwright.kernel import LaunchwrightError

T1 = "0190f0f0-0000-7000-8000-0000000000a1"
T2 = "0190f0f0-0000-7000-8000-0000000000a2"


def test_gives_the_tenant_of_the_innermost_block() -> None:
    seen = [current_tenant()]
    with as_tenant(T1.upper()):
        seen.append(require_tenant())
        with as_tenant(T2):
            seen.append(current_tenant())
        with as_tenant(None):
            seen.append(current_tenant())
        seen.append(current_tenant())
    seen.append(current_tenant())
    assert seen == [None, T1, T2, None, T1, None]


def test_restores_the_tenant_after_an_error_in_the_block() -> None:
    with as_tenant(T1):
        with pytest.raises(RuntimeError, match="boom"), as_tenant(T2):
            raise RuntimeError("boom")
        assert current_tenant() == T1


def test_refuses_a_missing_tenant_and_an_invalid_id() -> None:
    with pytest.raises(LaunchwrightError) as missing:
        require_tenant()
    with pytest.raises(LaunchwrightError) as invalid, as_tenant(f"{T1}\n"):
        pass
    assert (missing.value.code, invalid.value.code) == ("db.tenant.missing", "db.tenant.invalid")
    assert current_tenant() is None


async def test_keeps_the_tenants_of_parallel_tasks_apart() -> None:
    barrier = asyncio.Barrier(20)

    async def read(tenant_id: str) -> list[str | None]:
        with as_tenant(tenant_id):
            await barrier.wait()
            inner = await asyncio.create_task(asyncio.to_thread(current_tenant))
            await barrier.wait()
            return [inner, current_tenant()]

    tenants = [f"0190f0f0-0000-7000-8000-{i:012x}" for i in range(20)]
    found = await asyncio.gather(*(read(t) for t in tenants))
    assert found == [[t, t] for t in tenants]
    assert current_tenant() is None
