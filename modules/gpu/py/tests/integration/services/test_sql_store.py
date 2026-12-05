"""The SQL fleet store and the Postgres load source on the worker database of the test Postgres."""

from __future__ import annotations

from collections.abc import AsyncIterator
from datetime import UTC, datetime, timedelta

import psycopg
import pytest
from launchwright.db import create_engine
from launchwright.gpu import HostRecord, LedgerRow, SqlFleetStore, StrikeRecord, gpu_tables
from launchwright.gpu.placement import PostgresLoads
from launchwright.kernel import LaunchwrightError
from launchwright.queue import PostgresQueueDriver
from launchwright.queue.testing import jobs_table_sql

NOW = datetime(2026, 11, 11, 8, 0, tzinfo=UTC)
JOBS = "lwg_jobs"


@pytest.fixture
async def store(db_url: str) -> AsyncIterator[SqlFleetStore]:
    tables = gpu_tables("lwg_hosts", "lwg_ledger", "lwg_strikes")
    engine = create_engine(db_url)
    async with engine.begin() as conn:
        await conn.run_sync(tables.metadata.drop_all)
        await conn.run_sync(tables.metadata.create_all)
    yield SqlFleetStore(engine, tables)
    async with engine.begin() as conn:
        await conn.run_sync(tables.metadata.drop_all)
    await engine.dispose()


def host(host_id: str, **changes: object) -> HostRecord:
    base = HostRecord(
        id=host_id,
        label=f"lw-speech-{host_id}",
        pool="speech",
        shape="a100",
        provider="vast",
        trust="untrusted",
        price_minor=95,
        currency="USD",
        token_digest="d" * 64,
        services=("speech.transcribe",),
        created_at=NOW,
    )
    return HostRecord(**{**base.__dict__, **changes})


async def test_a_second_store_on_the_database_reads_the_reported_code(
    store: SqlFleetStore, db_url: str
) -> None:
    await store.add_host(host("h1"))
    await store.update_host("h1", base="0123456789ab", code="ba9876543210", release="7-abcdef0")
    replica = SqlFleetStore(create_engine(db_url), store.tables)
    try:
        found = await replica.get_host("h1")
    finally:
        await replica.engine.dispose()
    assert found is not None
    assert (found.base, found.code, found.release) == ("0123456789ab", "ba9876543210", "7-abcdef0")


async def test_keeps_the_last_service_states_of_a_host(store: SqlFleetStore) -> None:
    states = [
        {"name": "gpu.chat", "state": "ready", "ready": 1, "live": 1, "restarts": 0, "version": "2"}
    ]
    await store.add_host(host("h1"))
    assert (await store.update_host("h1", busy=1)).service_states is None
    await store.update_host("h1", service_states=states)
    kept = await store.update_host("h1", busy=0)
    assert kept.service_states == states


async def test_hosts_round_trip(store: SqlFleetStore) -> None:
    await store.add_host(host("h1"))
    await store.add_host(host("h2", created_at=NOW + timedelta(minutes=1)))
    with pytest.raises(LaunchwrightError) as info:
        await store.add_host(host("h1"))
    assert info.value.code == "gpu.host.exists"
    changed = await store.update_host("h1", state="running", last_beat_at=NOW, busy=2)
    assert changed.state == "running"
    assert changed.busy == 2
    assert changed.services == ("speech.transcribe",)
    await store.update_host("h2", state="released", released_at=NOW)
    assert [h.id for h in await store.hosts()] == ["h1"]
    assert [h.id for h in await store.hosts(live=False)] == ["h1", "h2"]
    since = NOW + timedelta(seconds=30)
    assert [h.id for h in await store.hosts(live=False, since=since)] == ["h2"]
    assert await store.get_host("h9") is None
    with pytest.raises(LaunchwrightError):
        await store.update_host("h9", state="dead")


async def test_ledger_rows_by_time_and_kind(store: SqlFleetStore) -> None:
    for i, kind in enumerate(("machine", "call", "call")):
        await store.add_ledger(
            LedgerRow(
                id=f"r{i}",
                at=NOW + timedelta(minutes=i),
                kind=kind,
                host_id="h1",
                provider="vast",
                shape="a100",
                pool="speech",
                seconds=60.0,
                amount_minor=2,
                currency="USD",
                service="speech.transcribe" if kind == "call" else None,
            )
        )
    rows = await store.ledger(NOW, NOW + timedelta(minutes=2))
    assert [r.id for r in rows] == ["r0", "r1"]
    assert [r.id for r in await store.ledger(NOW, NOW + timedelta(hours=1), "call")] == ["r1", "r2"]


def strike(strike_id: str, at: datetime, **changes: object) -> StrikeRecord:
    base = StrikeRecord(
        id=strike_id, provider="vast", machine="12", reason="no beat", at=at, owner="7"
    )
    return StrikeRecord(**{**base.__dict__, **changes})


async def test_keeps_the_machine_the_owner_and_the_ready_time_of_a_host(
    store: SqlFleetStore,
) -> None:
    await store.add_host(host("h1", provider_machine="12", provider_owner="7"))
    added = await store.get_host("h1")
    assert added is not None
    assert (added.provider_machine, added.provider_owner, added.ready_at) == ("12", "7", None)
    assert (await store.update_host("h1", ready_at=NOW)).ready_at == NOW


async def test_leaves_one_row_when_two_replicas_write_the_same_strike(
    store: SqlFleetStore, db_url: str
) -> None:
    replica = SqlFleetStore(create_engine(db_url), store.tables)
    try:
        await store.add_strike(strike("h1", NOW))
        await replica.add_strike(strike("h1", NOW + timedelta(minutes=1), reason="slow start"))
    finally:
        await replica.engine.dispose()
    assert await store.strikes(NOW) == [strike("h1", NOW)]


async def test_lists_the_open_strikes_at_or_after_a_time(store: SqlFleetStore) -> None:
    await store.add_strike(strike("h1", NOW - timedelta(seconds=1)))
    await store.add_strike(strike("h2", NOW + timedelta(minutes=1), note="slow disk"))
    await store.add_strike(strike("h3", NOW, owner=None))
    await store.add_strike(strike("h4", NOW, cleared_at=NOW))
    assert await store.strikes(NOW) == [
        strike("h3", NOW, owner=None),
        strike("h2", NOW + timedelta(minutes=1), note="slow disk"),
    ]


async def test_clears_every_open_strike_of_one_machine(store: SqlFleetStore) -> None:
    later = NOW + timedelta(hours=1)
    await store.add_strike(strike("h1", NOW))
    await store.add_strike(strike("h2", NOW))
    await store.add_strike(strike("h3", NOW, machine="13"))
    await store.add_strike(strike("h4", NOW, provider="other"))
    assert await store.clear_strikes("vast", "12", later) == 2
    assert await store.clear_strikes("vast", "12", later) == 0
    assert [s.id for s in await store.strikes(NOW)] == ["h3", "h4"]


async def test_postgres_loads_count_the_shared_job_table(db_url: str) -> None:
    table = JOBS
    with psycopg.connect(db_url, autocommit=True) as conn:
        conn.execute(f'DROP TABLE IF EXISTS "{table}"'.encode())
        for statement in jobs_table_sql(table):
            conn.execute(statement.encode())
    try:
        queue = PostgresQueueDriver({"url": db_url, "table": table})
        for _ in range(3):
            await queue.enqueue("speech.transcribe", {}, tenant_id=None)
        await queue.claim(["speech.transcribe"], "host-1", 30_000, 1)
        loads = await PostgresLoads(db_url, table).loads(["speech.transcribe", "image.generate"])
        load = loads["speech.transcribe"]
        assert (load.queued, load.running) == (2, 1)
        assert load.oldest_queued_seconds is not None
        assert load.oldest_queued_seconds >= 0
        assert "image.generate" not in loads
    finally:
        with psycopg.connect(db_url, autocommit=True) as conn:
            conn.execute(f'DROP TABLE IF EXISTS "{table}"'.encode())
