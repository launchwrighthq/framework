"""The builders and the runners of a config write on the caller's transaction."""

import uuid
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import psycopg
import pytest
import sqlalchemy as sa
from launchwright.config import (
    NO_ROW,
    ConfigReader,
    ConfigRegistry,
    config_key,
    load_config_document,
    set,
    set_sync,
    unset,
    unset_sync,
)
from launchwright.db import async_url
from launchwright.kernel import LaunchwrightError
from launchwright.testing import FakeClock
from psycopg import sql
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession
from sqlalchemy.orm import Session
from sqlalchemy.pool import NullPool

DOCUMENT = Path(__file__).parents[4] / "fixtures" / "registry" / "document.json"
KEY = "quota.daily_exports"
EXPORTS = config_key(
    KEY, {"type": "integer", "minimum": 0}, "Most exports per day", default=10, scopes=("account",)
)
END = "end-of-test"


@pytest.fixture
def channel() -> str:
    return f"lwcfg_{uuid.uuid4().hex[:12]}"


@pytest.fixture
def sync_engine(db_url: str) -> Iterator[sa.Engine]:
    engine = sa.create_engine(async_url(db_url), poolclass=NullPool)
    yield engine
    engine.dispose()


@pytest.fixture
def listener(db_url: str, channel: str) -> Iterator[psycopg.Connection[Any]]:
    conn = psycopg.connect(db_url, autocommit=True)
    conn.execute(sql.SQL("listen {}").format(sql.Identifier(channel)))
    yield conn
    conn.close()


@pytest.fixture
def reader(
    engine: AsyncEngine, table: str, audit: str, channel: str, clock: FakeClock
) -> ConfigReader:
    registry = ConfigRegistry(load_config_document(DOCUMENT).values()).add(EXPORTS)
    return ConfigReader(
        engine,
        registry,
        machine_id="m1",
        table=table,
        audit_table=audit,
        channel=channel,
        scopes=("account",),
        clock=clock,
    )


def notifies(listener: psycopg.Connection[Any], channel: str) -> list[str]:
    """The payloads on ``channel`` so far. A marker notify ends the read."""
    listener.execute("select pg_notify(%s, %s)", (channel, END))
    payloads: list[str] = []
    for note in listener.notifies(timeout=30):
        if note.payload == END:
            break
        payloads.append(note.payload)
    return payloads


def snapshot(engine: sa.Engine, table: str, audit: str) -> dict[str, list[tuple[Any, ...]]]:
    with engine.connect() as conn:
        rows = conn.execute(
            sa.text(
                f'select key, scope, scope_id, value, updated_by, reason, updated_at from "{table}"'
            )
        )
        log = conn.execute(
            sa.text(
                "select key, scope, scope_id, old_value, new_value, updated_by, reason "
                f'from "{audit}" order by id'
            )
        )
        return {"rows": [tuple(r) for r in rows], "audit": [tuple(r) for r in log]}


def clear(engine: sa.Engine, table: str, audit: str) -> None:
    with engine.begin() as conn:
        conn.execute(sa.text(f'truncate "{table}", "{audit}"'))


def write_sync(engine: sa.Engine, reader: ConfigReader, commit: bool) -> bool:
    with Session(engine) as s:
        set_sync(s, reader, KEY, 5, "ops", "cap", scope="account", scope_id="a1")
        set_sync(s, reader, KEY, 6, "ops", "more", scope="account", scope_id="a1")
        set_sync(s, reader, KEY, 20, "ops", "fleet")
        removed = unset_sync(s, reader, KEY, "ops", "back", scope="account", scope_id="a1")
        missing = unset_sync(s, reader, KEY, "ops", "none", scope="account", scope_id="a2")
        if commit:
            s.commit()
        else:
            s.rollback()
    return removed and not missing


async def write_async(engine: AsyncEngine, reader: ConfigReader, commit: bool) -> bool:
    async with AsyncSession(engine) as s:
        await set(s, reader, KEY, 5, "ops", "cap", scope="account", scope_id="a1")
        await set(s, reader, KEY, 6, "ops", "more", scope="account", scope_id="a1")
        await set(s, reader, KEY, 20, "ops", "fleet")
        removed = await unset(s, reader, KEY, "ops", "back", scope="account", scope_id="a1")
        missing = await unset(s, reader, KEY, "ops", "none", scope="account", scope_id="a2")
        if commit:
            await s.commit()
        else:
            await s.rollback()
    return removed and not missing


async def test_the_sync_and_the_async_runner_write_equal_rows_and_notifies(
    engine: AsyncEngine,
    sync_engine: sa.Engine,
    reader: ConfigReader,
    table: str,
    audit: str,
    listener: psycopg.Connection[Any],
    channel: str,
    clock: FakeClock,
) -> None:
    assert write_sync(sync_engine, reader, commit=True)
    by_sync = snapshot(sync_engine, table, audit)
    clear(sync_engine, table, audit)
    assert await write_async(engine, reader, commit=True)
    by_async = snapshot(sync_engine, table, audit)
    assert by_sync == by_async
    assert by_sync["rows"] == [(KEY, "global", "", 20, "ops", "fleet", clock.now())]
    assert by_sync["audit"] == [
        (KEY, "account", "a1", None, 5, "ops", "cap"),
        (KEY, "account", "a1", 5, 6, "ops", "more"),
        (KEY, "global", "", None, 20, "ops", "fleet"),
        (KEY, "account", "a1", 6, None, "ops", "back"),
    ]
    assert notifies(listener, channel) == [KEY, KEY], (
        "Postgres sends one notify per transaction for equal payloads"
    )


@pytest.mark.parametrize("runner", ["sync", "async"])
async def test_a_caller_rollback_leaves_no_row_and_no_notify(
    engine: AsyncEngine,
    sync_engine: sa.Engine,
    reader: ConfigReader,
    table: str,
    audit: str,
    listener: psycopg.Connection[Any],
    channel: str,
    runner: str,
) -> None:
    if runner == "sync":
        write_sync(sync_engine, reader, commit=False)
    else:
        await write_async(engine, reader, commit=False)
    assert snapshot(sync_engine, table, audit) == {"rows": [], "audit": []}
    assert notifies(listener, channel) == []


async def test_a_committed_runner_write_reaches_a_fresh_reader(
    sync_engine: sa.Engine, reader: ConfigReader, engine: AsyncEngine, table: str, audit: str
) -> None:
    with Session(sync_engine) as s:
        set_sync(s, reader, KEY, 3, "ops", "cap", scope="account", scope_id="a1")
        s.commit()
    fresh = ConfigReader(
        engine,
        reader.registry,
        machine_id="m1",
        table=table,
        audit_table=audit,
        scopes=("account",),
    )
    await fresh.refresh()
    assert fresh.for_scope(account="a1").get(KEY) == 3


@pytest.mark.parametrize("commit", [True, False])
def test_a_sync_runner_write_reaches_the_reader_cache_at_commit(
    sync_engine: sa.Engine, reader: ConfigReader, commit: bool
) -> None:
    scoped = reader.for_scope(account="a1")
    with Session(sync_engine) as s:
        set_sync(s, reader, KEY, 4, "ops", "cap", scope="account", scope_id="a1")
        assert scoped.get(KEY) == 10, "the cache waits for the commit"
        if commit:
            s.commit()
        else:
            s.rollback()
    assert scoped.get(KEY) == (4 if commit else 10)


async def test_an_async_runner_write_and_unset_reach_the_reader_cache_at_commit(
    engine: AsyncEngine, reader: ConfigReader
) -> None:
    async with AsyncSession(engine) as s:
        await set(s, reader, KEY, 7, "ops", "fleet")
        await s.commit()
    assert reader.get(KEY) == 7
    async with AsyncSession(engine) as s:
        assert await unset(s, reader, KEY, "ops", "back")
        await s.commit()
    assert reader.get(KEY) == 10


async def test_a_write_with_a_stale_expected_value_fails_with_a_conflict(
    engine: AsyncEngine, sync_engine: sa.Engine, reader: ConfigReader, table: str, audit: str
) -> None:
    await reader.set(KEY, 5, "ops", "first", expected=NO_ROW)
    with pytest.raises(LaunchwrightError) as again:
        await reader.set(KEY, 6, "ops", "second", expected=NO_ROW)
    assert again.value.code == "config.conflict"
    with Session(sync_engine) as s, pytest.raises(LaunchwrightError) as stale:
        set_sync(s, reader, KEY, 6, "ops", "stale", expected=4)
    assert stale.value.code == "config.conflict"
    async with AsyncSession(engine) as s:
        await set(s, reader, KEY, 6, "ops", "current", expected=5.0)
        await s.commit()
    assert reader.get(KEY) == 6
    assert snapshot(sync_engine, table, audit)["audit"] == [
        (KEY, "global", "", None, 5, "ops", "first"),
        (KEY, "global", "", 5, 6, "ops", "current"),
    ]


async def test_a_clear_with_a_stale_expected_value_fails_with_a_conflict(
    engine: AsyncEngine, sync_engine: sa.Engine, reader: ConfigReader, table: str, audit: str
) -> None:
    await reader.set(KEY, 5, "ops", "first")
    await reader.set(KEY, 6, "ops", "another operator")
    with pytest.raises(LaunchwrightError) as by_reader:
        await reader.reset(KEY, "ops", "clear", expected=5)
    with Session(sync_engine) as s, pytest.raises(LaunchwrightError) as by_sync:
        unset_sync(s, reader, KEY, "ops", "clear", expected=5)
    async with AsyncSession(engine) as s:
        with pytest.raises(LaunchwrightError) as by_async:
            await unset(s, reader, KEY, "ops", "clear", expected=NO_ROW)
    codes = [info.value.code for info in (by_reader, by_sync, by_async)]
    assert codes == ["config.conflict", "config.conflict", "config.conflict"]
    assert reader.get(KEY) == 6
    async with AsyncSession(engine) as s:
        assert await unset(s, reader, KEY, "ops", "clear", expected=6.0)
        await s.commit()
    assert not await reader.reset(KEY, "ops", "again", expected=NO_ROW)
    assert reader.get(KEY) == 10
    assert [row[4:] for row in snapshot(sync_engine, table, audit)["audit"]] == [
        (5, "ops", "first"),
        (6, "ops", "another operator"),
        (None, "ops", "clear"),
    ]


def test_a_runner_write_on_a_connection_reaches_the_reader_cache_at_commit(
    sync_engine: sa.Engine, reader: ConfigReader
) -> None:
    with sync_engine.connect() as conn:
        set_sync(conn, reader, KEY, 8, "ops", "edge")
        assert reader.get(KEY) == 10, "the cache waits for the commit"
        conn.commit()
    assert reader.get(KEY) == 8
