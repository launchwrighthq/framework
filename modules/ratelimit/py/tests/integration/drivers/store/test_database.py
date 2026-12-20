"""The rate store contract on the test Postgres of lw test, and a store whose table is missing."""

import asyncio
import logging
import uuid
from collections.abc import Iterator

import pytest
from launchwright.db import create_engine
from launchwright.kernel import LaunchwrightError
from launchwright.kernel.testing import contract_tests
from launchwright.ratelimit import (
    DatabaseRateStoreDriver,
    RateLimiter,
    RatelimitSettings,
    RateStoreManager,
    Step,
    create_table_sql,
)
from launchwright.ratelimit.testing import RATE_STORE_CONTRACT
from sqlalchemy import text

TABLE = f"lwrl_py_{uuid.uuid4().hex[:10]}"
URL: list[str] = []
"""The URL of the worker database: the module fixture sets it before the first test."""


async def _run(sql: str) -> None:
    engine = create_engine(URL[0])
    try:
        async with engine.begin() as conn:
            await conn.execute(text(sql))
    finally:
        await engine.dispose()


@pytest.fixture(scope="module", autouse=True)
def pg_table(db_url: str) -> Iterator[str]:
    URL[:] = [db_url]
    asyncio.run(_run(create_table_sql(TABLE)))
    yield TABLE
    asyncio.run(_run(f"drop table if exists {TABLE}"))


def database_store() -> DatabaseRateStoreDriver:
    return DatabaseRateStoreDriver({"url": URL[0], "table": TABLE})


test_database_contract = contract_tests(RATE_STORE_CONTRACT, database_store)


async def _missing_table_take(caplog: pytest.LogCaptureFixture) -> None:
    table = f"lwrl_missing_{uuid.uuid4().hex[:8]}"
    store = DatabaseRateStoreDriver({"url": URL[0], "table": table})
    policy = {"limit": 5, "window": "1m", "by": ["email"]}
    settings = RatelimitSettings.model_validate(
        {"store": "database", "policies": {"auth.sign-in": policy}}
    )
    stores = RateStoreManager({"default": "database", "drivers": {}})
    stores._cache["database"] = store
    rl = RateLimiter(settings, stores, logging.getLogger("test"))
    try:
        key = "rl:auth.sign-in:fw:victim%40example.com"
        with pytest.raises(LaunchwrightError) as info:
            await store.take(key, Step("fixed-window", 1, 1000, 1), 0)
        assert str(info.value) == "Database rate store take failed (UndefinedTable 42P01)."
        with caplog.at_level(logging.WARNING):
            assert not (await rl.take("auth.sign-in", {"email": "victim@example.com"})).ok
    finally:
        await store.close()
    logged = " ".join(f"{r.getMessage()} {r.__dict__}" for r in caplog.records)
    assert "UndefinedTable" in logged
    assert "victim" not in logged


def test_a_failing_database_store_logs_no_key(caplog: pytest.LogCaptureFixture) -> None:
    asyncio.run(_missing_table_take(caplog))


async def _charge_then_roll_back(
    rl: RateLimiter, store: DatabaseRateStoreDriver, subject: dict[str, str]
) -> None:
    async with store.engine.begin() as conn:
        assert (await rl.take("p", subject, conn=conn)).ok
        assert (await rl.peek("p", subject, conn=conn)).remaining == 1
        raise LaunchwrightError("test.rollback", "The caller rolls its transaction back.")


async def _take_in_transaction() -> None:
    store = database_store()
    policy = {"limit": 2, "window": "1m", "by": ["user"]}
    settings = RatelimitSettings.model_validate({"store": "database", "policies": {"p": policy}})
    stores = RateStoreManager({"default": "database", "drivers": {}})
    stores._cache["database"] = store
    rl = RateLimiter(settings, stores, logging.getLogger("test"), now=lambda: 1_800_000_000_000)
    subject = {"user": f"u-{uuid.uuid4().hex[:8]}"}
    try:
        with pytest.raises(LaunchwrightError, match="rolls its transaction back"):
            await _charge_then_roll_back(rl, store, subject)
        assert (await rl.peek("p", subject)).remaining == 2
        async with store.engine.begin() as conn:
            await rl.take("p", subject, conn=conn)
        assert (await rl.peek("p", subject)).remaining == 1
    finally:
        await store.close()


def test_a_take_on_the_connection_of_a_caller_rolls_back_with_it() -> None:
    asyncio.run(_take_in_transaction())
