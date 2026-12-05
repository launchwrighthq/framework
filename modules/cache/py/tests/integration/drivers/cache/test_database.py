"""The cache contract on the database driver on the worker database of lw test, and the sweeper."""

import asyncio
import uuid
from collections.abc import Iterator

import psycopg
import pytest
from launchwright.cache import CacheProvider, DatabaseCacheDriver, sweep_expired
from launchwright.cache.provider import cache_settings
from launchwright.cache.testing import CACHE_CONTRACT
from launchwright.kernel import LaunchwrightError, Settings
from launchwright.kernel.testing import contract_tests

URL = ""
"""The worker database of lw test. The module fixture ``entries_table`` sets it."""
TABLE = f"lwc_py_{uuid.uuid4().hex[:10]}"


def table_sql(table: str) -> str:
    """The SQL that ``lw db diff`` writes for ``cache.entries`` of the TS schema."""
    return (
        f"CREATE TABLE \"{table}\" (tenant text DEFAULT '' NOT NULL, key text NOT NULL,"
        f" value jsonb NOT NULL, expires_at timestamp with time zone,"
        f' CONSTRAINT "{table}_pk" PRIMARY KEY (tenant, key));'
        f' CREATE INDEX "{table}_expires_at_index" ON "{table}" (expires_at)'
    )


@pytest.fixture(scope="module", autouse=True)
def entries_table(db_url: str) -> Iterator[None]:
    global URL
    URL = db_url
    with psycopg.connect(URL, autocommit=True) as conn:
        for statement in table_sql(TABLE).split("; "):
            conn.execute(statement.encode())
    yield
    with psycopg.connect(URL, autocommit=True) as conn:
        conn.execute(f'DROP TABLE IF EXISTS "{TABLE}"'.encode())


def driver(tenant: str | None = None) -> DatabaseCacheDriver:
    # Each case gets its own tenant, so the cases share the table but no keys.
    return DatabaseCacheDriver({"url": URL, "table": TABLE, "tenant": tenant or uuid.uuid4().hex})


test_database_contract = contract_tests(CACHE_CONTRACT, driver)


def test_parallel_incr_gives_each_value_once() -> None:
    d = driver()

    async def run() -> list[int | None]:
        return await asyncio.gather(*(d.incr("race", 1, 60_000) for _ in range(30)))

    assert sorted(v or 0 for v in asyncio.run(run())) == list(range(1, 31))


def test_incr_on_text_raises_cache_command() -> None:
    d = driver()

    async def run() -> None:
        await d.set("text", "abc")
        await d.incr("text")

    with pytest.raises(LaunchwrightError) as info:
        asyncio.run(run())
    assert info.value.code == "cache.command"


def test_sweep_deletes_only_expired_rows_in_batches() -> None:
    tenant = uuid.uuid4().hex
    live = driver(tenant)

    async def run() -> tuple[int, int, object, object]:
        await live.set("forever", 1)
        await live.set("later", 2, 60_000)
        async with await psycopg.AsyncConnection.connect(URL, autocommit=True) as conn:
            await conn.execute(
                f"insert into \"{TABLE}\" (tenant, key, value, expires_at) select %s, 'old:' || g,"
                " '1'::jsonb, now() - interval '1 minute' from generate_series(1, 7) g",
                (tenant,),
            )
            deleted = await sweep_expired(conn, TABLE, 3)
            cur = await conn.execute(f'select count(*) from "{TABLE}" where tenant = %s', (tenant,))
            row = await cur.fetchone()
        return (
            deleted,
            int(row[0]) if row else -1,
            await live.get("forever"),
            await live.get("later"),
        )

    deleted, left, forever, later = asyncio.run(run())
    assert deleted >= 7
    assert (left, forever, later) == (2, 1, 2)


def test_settings_take_db_url_and_table_map() -> None:
    settings = Settings(
        {
            "cache": {"default": "database"},
            "db": {"url": "postgresql://x/y", "tables": {"cache": {"entries": "kv"}}},
        }
    )
    database = cache_settings(settings).drivers["database"]
    assert database == {"url": "postgresql://x/y", "table": "kv"}
    CacheProvider().boot(settings)
