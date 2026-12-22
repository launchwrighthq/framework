"""The SQL fleet store and the Postgres load source on the worker database of the test Postgres."""

from __future__ import annotations

import asyncio
import uuid
from collections.abc import AsyncIterator, Awaitable, Callable, Iterator
from datetime import UTC, datetime, timedelta

import psycopg
import pytest
from launchwright.db import create_engine
from launchwright.gpu import LedgerRow, SqlFleetStore, StrikeRecord, gpu_tables
from launchwright.gpu.placement import PostgresLoads
from launchwright.gpu.services.events import HOST_ADDED, HOST_STATE_CHANGED
from launchwright.kernel import EventBus, LaunchwrightError
from launchwright.queue import Outbox, PostgresQueueDriver
from launchwright.queue.testing import jobs_table_sql, outbox_table_sql

from ...support.environments import CHECKS, StoreOf, host
from ...support.last_place import rents_for_the_last_place

NOW = datetime(2026, 11, 11, 8, 0, tzinfo=UTC)
JOBS = "lwg_jobs"


@pytest.fixture
async def store(db_url: str) -> AsyncIterator[SqlFleetStore]:
    tables = gpu_tables(
        "lwg_hosts",
        "lwg_ledger",
        "lwg_strikes",
        fleet_state="lwg_state",
        limit_events="lwg_limits",
    )
    engine = create_engine(db_url)
    async with engine.begin() as conn:
        await conn.run_sync(tables.metadata.drop_all)
        await conn.run_sync(tables.metadata.create_all)
    yield SqlFleetStore(engine, tables, environment=None)
    async with engine.begin() as conn:
        await conn.run_sync(tables.metadata.drop_all)
    await engine.dispose()


async def test_a_second_store_on_the_database_reads_the_reported_code(
    store: SqlFleetStore, db_url: str
) -> None:
    await store.add_host(host("h1"))
    await store.update_host("h1", base="0123456789ab", code="ba9876543210", release="7-abcdef0")
    replica = SqlFleetStore(create_engine(db_url), store.tables, environment=None)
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
    replica = SqlFleetStore(create_engine(db_url), store.tables, environment=None)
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


async def test_leaves_no_host_row_after_the_caller_rolls_back(store: SqlFleetStore) -> None:
    async with store.engine.connect() as conn:
        tx = await conn.begin()
        await store.add_host(host("h1"), conn=conn)
        await store.update_host("h1", conn=conn, state="running")
        await store.update_host_if("h1", "running", conn=conn, state="draining")
        await tx.rollback()
    assert await store.hosts(live=False) == []


async def test_commits_a_host_with_the_transaction_of_the_caller(store: SqlFleetStore) -> None:
    async with store.engine.begin() as conn:
        await store.add_host(host("h1"), conn=conn)
    found = await store.get_host("h1")
    assert found is not None
    assert found.state == "requested"


async def test_emits_the_added_host_and_each_state_change(store: SqlFleetStore) -> None:
    seen: list[tuple[str, object]] = []
    bus = EventBus()
    bus.on(HOST_ADDED, lambda p: seen.append((HOST_ADDED.name, p)))
    bus.on(HOST_STATE_CHANGED, lambda p: seen.append((HOST_STATE_CHANGED.name, p)))
    emitting = SqlFleetStore(store.engine, store.tables, environment=None, events=bus)
    await emitting.add_host(host("h1"))
    await emitting.update_host("h1", busy=1, last_beat_at=NOW)
    await emitting.update_host("h1", state="running")
    await emitting.update_host("h1", state="running", last_beat_at=NOW)
    await emitting.update_host_if("h1", "running", state="draining")
    assert await emitting.update_host_if("h1", "running", state="dead") is None
    await emitting.update_host("h1", state="released", release_reason="idle")
    moved = {"hostId": "h1", "pool": "speech", "provider": "vast"}
    assert seen == [
        (
            "gpu.host_added",
            {
                "hostId": "h1",
                "label": "lw-speech-h1",
                "pool": "speech",
                "shape": "a100",
                "provider": "vast",
                "state": "requested",
            },
        ),
        (
            "gpu.host_state_changed",
            {**moved, "previous": "requested", "state": "running", "releaseReason": None},
        ),
        (
            "gpu.host_state_changed",
            {**moved, "previous": "running", "state": "draining", "releaseReason": None},
        ),
        (
            "gpu.host_state_changed",
            {**moved, "previous": "draining", "state": "released", "releaseReason": "idle"},
        ),
    ]


async def add_in_caller_tx(emitting: SqlFleetStore, host_id: str, *, commit: bool) -> None:
    async with emitting.engine.connect() as conn:
        tx = await conn.begin()
        await emitting.add_host(host(host_id), conn=conn)
        await (tx.commit() if commit else tx.rollback())


async def test_calls_the_listener_of_a_host_added_in_the_caller_tx_after_its_commit_only(
    store: SqlFleetStore,
) -> None:
    seen: list[object] = []
    bus = EventBus()
    bus.on(HOST_ADDED, lambda p: seen.append(p["hostId"]))
    emitting = SqlFleetStore(store.engine, store.tables, environment=None, events=bus)
    await add_in_caller_tx(emitting, "rolled", commit=False)
    await bus.settled()
    assert seen == []
    await add_in_caller_tx(emitting, "kept", commit=True)
    await bus.settled()
    assert seen == ["kept"]


@pytest.fixture
def outbox_table(db_url: str) -> Iterator[str]:
    name = f"lwg_outbox_{uuid.uuid4().hex[:10]}"
    with psycopg.connect(db_url, autocommit=True) as conn:
        for statement in outbox_table_sql(name):
            conn.execute(statement.encode())
    yield name
    with psycopg.connect(db_url, autocommit=True) as conn:
        conn.execute(f'DROP TABLE IF EXISTS "{name}_deliveries", "{name}"'.encode())


async def test_writes_the_outbox_row_of_a_host_added_in_the_caller_tx_with_it(
    store: SqlFleetStore, db_url: str, outbox_table: str
) -> None:
    bus = EventBus()
    bus.set_transport(Outbox(db_url, table=outbox_table).publish)
    emitting = SqlFleetStore(store.engine, store.tables, environment=None, events=bus)
    await add_in_caller_tx(emitting, "rolled", commit=False)
    await add_in_caller_tx(emitting, "kept", commit=True)
    with psycopg.connect(db_url) as conn:
        rows = conn.execute(f'SELECT name, payload FROM "{outbox_table}"'.encode()).fetchall()
    assert [(r[0], r[1]["hostId"]) for r in rows] == [(HOST_ADDED.name, "kept")]


@pytest.mark.parametrize("check", CHECKS)
async def test_keeps_the_rules_of_two_environments(
    store: SqlFleetStore, check: Callable[[StoreOf], Awaitable[None]]
) -> None:
    await check(lambda name: SqlFleetStore(store.engine, store.tables, environment=name))


async def test_gives_the_last_place_to_one_of_two_processes(
    store: SqlFleetStore, db_url: str
) -> None:
    engines = [create_engine(db_url) for _ in range(2)]
    try:
        for n in range(10):
            stores = [
                SqlFleetStore(engine, store.tables, environment=f"run-{n}") for engine in engines
            ]
            # The host ids of an earlier round exist, so each round starts with no host.
            async with store.engine.begin() as conn:
                await conn.execute(store.tables.hosts.delete())
            refusals = await asyncio.gather(*rents_for_the_last_place(*stores))
            assert sorted(r is None for r in refusals) == [False, True]
            assert len(await stores[0].hosts()) == 1
    finally:
        for engine in engines:
            await engine.dispose()


async def test_marks_a_limit_once_from_two_processes(store: SqlFleetStore, db_url: str) -> None:
    engines = [create_engine(db_url) for _ in range(2)]
    try:
        stores = [SqlFleetStore(e, store.tables, environment="production") for e in engines]
        marks = await asyncio.gather(
            *(s.mark_limit("2026-11-11", "group", "video", "reached", NOW) for s in stores)
        )
    finally:
        for engine in engines:
            await engine.dispose()
    assert sorted(marks) == [False, True]
