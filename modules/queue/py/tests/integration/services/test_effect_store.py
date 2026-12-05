"""The guarded statements of ``PostgresEffectStore`` against contracts/jobs/effects.json."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

import psycopg
from launchwright.queue import PostgresEffectStore, PostgresQueueDriver

from ...support.effect_moves import NAME, Seeded, contract_pairs, observed_pairs
from ...support.queue_tables import queue_tables

KIND = "report.send"


async def test_moves_effects_only_by_the_transitions_of_the_contract(db_url: str) -> None:
    with queue_tables(db_url) as tables:
        driver = PostgresQueueDriver(tables.config)
        store = PostgresEffectStore(driver.config)

        async def seed(state: str | None) -> Seeded:
            await driver.enqueue(KIND, {}, tenant_id=None)
            [job] = await driver.claim([KIND], "w1", 30_000, 1)
            effect_id = str(uuid.uuid4())
            if state is not None:
                with psycopg.connect(db_url, autocommit=True) as conn:
                    conn.execute(
                        f'INSERT INTO "{tables.effects}" (id, job_id, name, key, state)'
                        " VALUES (%s, %s, %s, %s, %s)".encode(),
                        (effect_id, job.id, NAME, effect_id, state),
                    )
            return Seeded(store, effect_id, job.id, "w1", effect_id)

        pairs = await observed_pairs(seed)
    assert pairs == contract_pairs("worker", "sweeper", "reconciler")


async def test_keeps_a_null_job_id_of_a_reserve_with_no_job(db_url: str) -> None:
    with queue_tables(db_url) as tables:
        store = PostgresEffectStore(PostgresQueueDriver(tables.config).config)
        effect_id = str(uuid.uuid4())
        with psycopg.connect(db_url, autocommit=True) as conn:
            conn.execute(
                f'INSERT INTO "{tables.effects}" (id, name, key, state)'
                " VALUES (%s, %s, %s, 'reserved')".encode(),
                (effect_id, NAME, effect_id),
            )
        found = await store.get(NAME, effect_id)
    assert found is not None
    assert (found.id, found.job_id, found.state) == (effect_id, None, "reserved")


def _uncertain(url: str, table: str, name: str, policy: str, due: str | None) -> str:
    """Insert an ``uncertain`` effect whose check is due at ``due`` (a SQL time) or never."""
    effect_id = str(uuid.uuid4())
    with psycopg.connect(url, autocommit=True) as conn:
        conn.execute(
            f'INSERT INTO "{table}" (id, name, key, state, policy, next_check_at)'
            f" VALUES (%s, %s, %s, 'uncertain', %s, {due or 'NULL'})".encode(),
            (effect_id, name, effect_id, policy),
        )
    return effect_id


async def test_claims_due_effects_of_its_names_once_and_escalates_old_orphans(
    db_url: str,
) -> None:
    hour_ago = "now() - interval '1 hour'"
    with queue_tables(db_url) as tables:
        store = PostgresEffectStore(PostgresQueueDriver(tables.config).config)
        mine = _uncertain(db_url, tables.effects, "py.post", "reconcile", "now()")
        other = _uncertain(db_url, tables.effects, "ts.post", "reconcile", "now()")
        old = _uncertain(db_url, tables.effects, "ts.old", "reconcile", hour_ago)
        assert [e.id for e in await store.due(10, ["py.post"], 300_000)] == [mine]
        assert await store.due(10, ["py.post"], 300_000) == []
        [orphan] = await store.orphans(["py.post"], datetime.now(UTC) - timedelta(minutes=10), 10)
        found = await store.get("ts.post", other)
    assert (orphan.id, orphan.checks, orphan.next_check_at) == (old, 1, None)
    assert found is not None
    assert (found.checks, found.next_check_at is not None) == (0, True)


async def test_lists_escalated_and_manual_effects_but_no_idempotent_one(db_url: str) -> None:
    with queue_tables(db_url) as tables:
        store = PostgresEffectStore(PostgresQueueDriver(tables.config).config)
        escalated = _uncertain(db_url, tables.effects, "a.send", "reconcile", None)
        manual = _uncertain(db_url, tables.effects, "b.send", "manual", None)
        _uncertain(db_url, tables.effects, "c.post", "idempotent", None)
        found = await store.escalated(10)
    assert sorted(e.id for e in found) == sorted([escalated, manual])


def _aged(url: str, table: str, name: str, state: str, minutes: int) -> str:
    """Insert an effect created ``minutes`` before now."""
    effect_id = str(uuid.uuid4())
    with psycopg.connect(url, autocommit=True) as conn:
        conn.execute(
            f'INSERT INTO "{table}" (id, name, key, state, created_at)'
            " VALUES (%s, %s, %s, %s, now() - %s * interval '1 minute')".encode(),
            (effect_id, name, effect_id, state, minutes),
        )
    return effect_id


async def test_pages_the_effects_of_a_state_newest_first_with_their_total(db_url: str) -> None:
    with queue_tables(db_url) as tables:
        store = PostgresEffectStore(PostgresQueueDriver(tables.config).config)
        failed = [_aged(db_url, tables.effects, "a.send", "failed", m) for m in range(1, 6)]
        _aged(db_url, tables.effects, "a.send", "confirmed", 0)
        found = await store.page(state="failed", limit=2, offset=2)
    assert ([e.id for e in found.rows], found.total) == (failed[2:4], len(failed))


async def test_pages_the_effects_of_one_name_and_state(db_url: str) -> None:
    with queue_tables(db_url) as tables:
        store = PostgresEffectStore(PostgresQueueDriver(tables.config).config)
        mine = _aged(db_url, tables.effects, "a.send", "uncertain", 1)
        _aged(db_url, tables.effects, "b.send", "uncertain", 2)
        _aged(db_url, tables.effects, "a.send", "failed", 3)
        by_name = await store.page(name="a.send")
        by_both = await store.page(state="uncertain", name="a.send")
        everything = await store.page()
    assert (by_name.total, [e.id for e in by_both.rows], by_both.total) == (2, [mine], 1)
    assert (len(everything.rows), everything.total) == (3, 3)
