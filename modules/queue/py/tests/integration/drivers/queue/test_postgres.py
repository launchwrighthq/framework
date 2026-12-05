"""The queue contract on the postgres driver, on the worker database of lw test."""

import asyncio
import uuid
from collections.abc import Iterator
from datetime import UTC, datetime
from typing import Any, ClassVar, Self

import psycopg
import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.kernel.testing import contract_tests
from launchwright.queue import (
    Lanes,
    LeaseLossPolicy,
    LostLease,
    PostgresQueueDriver,
    settled_event,
)
from launchwright.queue.services.cleanup import CLEANUP_CHUNK
from launchwright.queue.testing import (
    QUEUE_AFFINITY_CONTRACT,
    QUEUE_CONTRACT,
    QUEUE_NOTIFY_CONTRACT,
    QUEUE_WAIT_CONTRACT,
    effects_table_sql,
    inbound_table_sql,
    jobs_table_sql,
)
from psycopg import sql
from psycopg.rows import DictRow, dict_row

from ....support.queue_tables import queue_tables

PAST = datetime(2026, 1, 1, tzinfo=UTC)
"""A run time before now: a job with it is due."""
URL = ""
"""The worker database of lw test. The module fixture ``jobs_table`` sets it."""
TABLE = f"lwq_py_{uuid.uuid4().hex[:10]}"
INBOUND = f"{TABLE}_inbound"
EFFECTS = f"{TABLE}_effects"


@pytest.fixture(scope="module", autouse=True)
def jobs_table(db_url: str) -> Iterator[None]:
    global URL
    URL = db_url
    with psycopg.connect(URL, autocommit=True) as conn:
        ddl = [*jobs_table_sql(TABLE), *inbound_table_sql(INBOUND), *effects_table_sql(EFFECTS)]
        for statement in ddl:
            conn.execute(statement.encode())
    yield
    with psycopg.connect(URL, autocommit=True) as conn:
        conn.execute(f'DROP TABLE IF EXISTS "{TABLE}", "{INBOUND}", "{EFFECTS}"'.encode())


def driver() -> PostgresQueueDriver:
    return PostgresQueueDriver(
        {"url": URL, "table": TABLE, "inboundTable": INBOUND, "effectsTable": EFFECTS}
    )


test_postgres_contract = contract_tests(QUEUE_CONTRACT, driver)
test_postgres_wait_contract = contract_tests(QUEUE_WAIT_CONTRACT, driver)
test_postgres_affinity_contract = contract_tests(QUEUE_AFFINITY_CONTRACT, driver)
test_postgres_notify_contract = contract_tests(QUEUE_NOTIFY_CONTRACT, driver)


def kind() -> str:
    return f"pg.k{uuid.uuid4().hex[:10]}"


def expire(job_id: str) -> None:
    with psycopg.connect(URL, autocommit=True) as conn:
        conn.execute(
            f"UPDATE \"{TABLE}\" SET lease_until = now() - interval '1 second'"
            " WHERE id = %s".encode(),
            (job_id,),
        )


async def lose_lease(d: PostgresQueueDriver, k: str, policy: LeaseLossPolicy) -> str:
    [job] = await d.claim([k], "w1", 5_000, 1)
    expire(job.id)
    await d.sweep({k: policy})
    return job.id


async def row(d: PostgresQueueDriver, job_id: str) -> dict[str, object]:
    found = await d.state(job_id)
    assert found is not None
    return found


@pytest.mark.parametrize(
    ("mode", "state", "owner"),
    [("retry", "queued", None), ("hold", "waiting", "job.held:{id}"), ("fail", "dead", None)],
)
async def test_ends_an_expired_lease_by_the_policy_of_the_kind(
    mode: str, state: str, owner: str | None
) -> None:
    d, k = driver(), kind()
    job_id = await d.enqueue(k, {}, tenant_id=None)
    await lose_lease(d, k, LeaseLossPolicy(mode))
    found = await row(d, job_id)
    want_owner = None if owner is None else owner.format(id=job_id)
    assert (found["state"], found["lease_owner"], found["lease_losses"]) == (state, want_owner, 1)
    assert found["attempts"] == (1 if state == "dead" else 0)


async def test_kills_a_job_at_its_third_lease_loss() -> None:
    d, k = driver(), kind()
    job_id = await d.enqueue(k, {}, tenant_id=None)
    for _ in range(3):
        await lose_lease(d, k, LeaseLossPolicy())
    found = await row(d, job_id)
    assert (found["state"], found["lease_losses"], found["last_error"]) == (
        "dead",
        3,
        "lease lost 3 times",
    )


async def test_moves_a_submitted_effect_to_uncertain_when_the_lease_ends() -> None:
    d, k = driver(), kind()
    job_id = await d.enqueue(k, {}, tenant_id=None)
    [job] = await d.claim([k], "w1", 5_000, 1)
    effect_id = str(uuid.uuid4())
    with psycopg.connect(URL, autocommit=True) as conn:
        conn.execute(
            f'INSERT INTO "{EFFECTS}" (id, job_id, name, key, state) VALUES'
            " (%s, %s, 'report.push', %s, 'submitted')".encode(),
            (effect_id, job.id, effect_id),
        )
    expire(job.id)
    await d.sweep()
    found = await row(d, job_id)
    assert (found["state"], found["lease_owner"], found["attempts"]) == (
        "waiting",
        settled_event(effect_id),
        0,
    )
    with psycopg.connect(URL) as conn:
        fetched = conn.execute(
            f'SELECT state FROM "{EFFECTS}" WHERE id = %s'.encode(), (effect_id,)
        ).fetchone()
    assert fetched == ("uncertain",)


async def test_requeues_the_job_of_an_idempotent_effect_by_its_lease_loss_policy() -> None:
    d, k = driver(), kind()
    job_id = await d.enqueue(k, {}, tenant_id=None)
    [job] = await d.claim([k], "w1", 5_000, 1)
    effect_id = str(uuid.uuid4())
    with psycopg.connect(URL, autocommit=True) as conn:
        conn.execute(
            f'INSERT INTO "{EFFECTS}" (id, job_id, name, key, state, policy) VALUES'
            " (%s, %s, 'report.push', %s, 'submitted', 'idempotent')".encode(),
            (effect_id, job.id, effect_id),
        )
    expire(job.id)
    await d.sweep({k: LeaseLossPolicy()})
    found = await row(d, job_id)
    assert (found["state"], found["lease_owner"], found["attempts"], found["lease_losses"]) == (
        "queued",
        None,
        0,
        1,
    )
    with psycopg.connect(URL) as conn:
        fetched = conn.execute(
            f'SELECT state FROM "{EFFECTS}" WHERE id = %s'.encode(), (effect_id,)
        ).fetchone()
    assert fetched == ("uncertain",)


async def test_leaves_the_expired_lease_of_a_kind_that_the_policies_do_not_name() -> None:
    d, k = driver(), kind()
    job_id = await d.enqueue(k, {}, tenant_id=None)
    [job] = await d.claim([k], "w1", 5_000, 1)
    expire(job.id)
    await d.sweep({kind(): LeaseLossPolicy("fail")})
    assert (await row(d, job_id))["state"] == "running"
    await d.sweep({k: LeaseLossPolicy("hold")})
    assert (await row(d, job_id))["lease_owner"] == f"job.held:{job_id}"


async def test_refuses_a_fail_after_the_lease_ended() -> None:
    d, k = driver(), kind()
    job_id = await d.enqueue(k, {}, tenant_id=None)
    await d.claim([k], "w1", 5_000, 1)
    expire(job_id)
    with pytest.raises(LaunchwrightError) as caught:
        await d.fail(job_id, "RuntimeError: late", datetime.now(UTC), "w1")
    found = await row(d, job_id)
    want = ("queue.job.state", "running", 1)
    assert (caught.value.code, found["state"], found["attempts"]) == want


async def test_stops_a_running_job_only_after_a_cancel_request() -> None:
    d, k = driver(), kind()
    job_id = await d.enqueue(k, {}, tenant_id=None)
    await d.claim([k], "w1", 5_000, 1)
    with pytest.raises(LaunchwrightError) as caught:
        await d.stop_cancelled(job_id, "w1")
    with psycopg.connect(URL, autocommit=True) as conn:
        conn.execute(
            f'UPDATE "{TABLE}" SET cancel_requested_at = now() WHERE id = %s'.encode(), (job_id,)
        )
    await d.stop_cancelled(job_id, "w1")
    found = await row(d, job_id)
    assert (caught.value.code, found["state"], found["lease_owner"]) == (
        "queue.job.state",
        "cancelled",
        None,
    )


async def test_saves_the_result_and_reports_a_cancel_request() -> None:
    d, k = driver(), kind()
    job_id = await d.enqueue(k, {}, tenant_id=None)
    await d.claim([k], "w1", 5_000, 1)
    assert await d.heartbeat(job_id, 5_000, "w1") is False
    with psycopg.connect(URL, autocommit=True) as conn:
        conn.execute(
            f'UPDATE "{TABLE}" SET cancel_requested_at = now() WHERE id = %s'.encode(), (job_id,)
        )
    assert await d.heartbeat(job_id, 5_000, "w1") is True
    await d.complete(job_id, "w1", {"report_id": "p1"})
    assert (await row(d, job_id))["result"] == {"report_id": "p1"}


async def test_releases_a_job_that_did_not_start_with_its_attempt_back() -> None:
    d, k = driver(), kind()
    job_id = await d.enqueue(k, {}, tenant_id=None)
    await d.claim([k], "w1", 5_000, 1)
    await d.release(job_id, "w1")
    found = await row(d, job_id)
    assert (found["state"], found["attempts"], found["generation"]) == ("queued", 0, 1)


@pytest.fixture
def paused_kind() -> Iterator[str]:
    """A kind that a pattern of ``queue_pauses`` matches; the pattern goes after the test."""
    k = kind()
    pattern = k[:-2] + "*"
    with psycopg.connect(URL, autocommit=True) as conn:
        conn.execute(
            b"INSERT INTO queue_pauses (pattern, actor_id, reason) VALUES (%s, 'u1', 'test')",
            (pattern,),
        )
    yield k
    with psycopg.connect(URL, autocommit=True) as conn:
        conn.execute(b"DELETE FROM queue_pauses WHERE pattern = %s", (pattern,))


async def test_claims_no_job_of_a_kind_that_a_pause_pattern_matches(paused_kind: str) -> None:
    d = driver()
    job_id = await d.enqueue(paused_kind, {}, tenant_id=None)
    claimed = await d.claim([paused_kind], "w1", 5_000, 1)
    one = await d.claim_one(job_id, 0, [paused_kind], "w1", 5_000)
    assert (claimed, one, (await row(d, job_id))["state"]) == ([], None, "queued")


async def test_connects_with_a_sqlalchemy_url_of_the_db_section() -> None:
    sqlalchemy_url = URL.replace("postgresql://", "postgresql+psycopg://", 1)
    d = PostgresQueueDriver(
        {"url": sqlalchemy_url, "table": TABLE, "inboundTable": INBOUND, "effectsTable": EFFECTS}
    )
    job_id = await d.enqueue(kind(), {}, tenant_id=None)
    assert (await row(d, job_id))["state"] == "queued"


async def test_calls_the_lease_lost_hook_with_the_job_and_its_last_owner() -> None:
    d, k = driver(), kind()
    tenant = str(uuid.uuid4())
    job_id = await d.enqueue(k, {"binding": "b-7"}, tenant_id=tenant)
    [job] = await d.claim([k], "w1", 5_000, 1)
    expire(job.id)
    lost: list[LostLease] = []

    async def hook(found: LostLease) -> None:
        lost.append(found)

    await d.sweep({k: LeaseLossPolicy("hold")}, hook)
    await d.sweep({k: LeaseLossPolicy("hold")}, hook)
    assert lost == [LostLease(job_id, k, {"binding": "b-7"}, tenant, "waiting", 1, "w1")]


async def test_keeps_a_caller_job_id_and_the_state_data_of_a_run() -> None:
    d, k = driver(), kind()
    chosen = str(uuid.uuid4())
    assert await d.enqueue(k, {}, tenant_id=None, id=chosen) == chosen
    assert await d.enqueue(k, {"again": True}, tenant_id=None, id=chosen) == chosen
    [first] = await d.claim([k], "w1", 5_000, 1)
    await d.save_state(chosen, {"step": 3}, "w1")
    await d.fail(chosen, "RuntimeError: x", PAST, "w1")
    [second] = await d.claim([k], "w1", 5_000, 1)
    found = await row(d, chosen)
    assert (first.state_data, second.state_data, found["payload"]) == (None, {"step": 3}, {})


async def test_refuses_saved_state_after_the_lease_ended() -> None:
    d, k = driver(), kind()
    job_id = await d.enqueue(k, {}, tenant_id=None)
    await d.claim([k], "w1", 5_000, 1)
    expire(job_id)
    with pytest.raises(LaunchwrightError) as caught:
        await d.save_state(job_id, {"step": 1}, "w1")
    assert caught.value.code == "queue.job.state"


async def test_gives_a_job_with_affinity_only_to_a_worker_of_that_affinity() -> None:
    d, k = driver(), kind()
    pinned = await d.enqueue(k, {}, tenant_id=None, affinity="host-1")
    plain = await d.claim([k], "w1", 5_000, 5)
    other = await d.claim_one(pinned, 0, [k], "w2", 5_000, affinity="host-2")
    mine = await d.claim([k], "w3", 5_000, 5, affinity="host-1")
    found = await row(d, pinned)
    assert (plain, other, [j.id for j in mine], found["affinity"]) == (
        [],
        None,
        [pinned],
        "host-1",
    )


async def test_sets_the_priority_of_a_resumed_job() -> None:
    d, k = driver(), kind()
    job_id = await d.enqueue(k, {}, tenant_id=None)
    await d.claim([k], "w1", 5_000, 1)
    event = f"pool.ready:{job_id}"
    await d.suspend(job_id, event, owner="w1")
    assert await d.resume(event, priority=10) == 1
    found = await row(d, job_id)
    assert (found["state"], found["priority"]) == ("queued", 10)


async def test_claims_by_the_payload_rule_of_a_lane() -> None:
    d, k = driver(), kind()
    lanes = Lanes({"task": [k], "task-api": [f"{k}[binding=api]"]})
    api_job = await d.enqueue(k, {"binding": "api"}, tenant_id=None)
    web_job = await d.enqueue(k, {"binding": "web"}, tenant_id=None)
    web = await d.claim([k], "w1", 5_000, 5, routes=lanes.routes([k], ["task"]))
    api = await d.claim([k], "w2", 5_000, 5, routes=lanes.routes([k], ["task-api"]))
    assert ([j.id for j in web], [j.id for j in api]) == ([web_job], [api_job])


async def test_counts_ready_and_dead_jobs_per_kind() -> None:
    d, k = driver(), kind()
    dead = await d.enqueue(k, {}, tenant_id=None)
    await d.claim([k], "w1", 5_000, 1)
    await d.fail(dead, "RuntimeError: x", None, "w1")
    await d.enqueue(k, {}, tenant_id=None, run_at=PAST)
    [stats] = [s for s in await d.stats() if s.kind == k]
    assert (stats.depth, stats.dead, stats.oldest_age_seconds > 0) == (1, 1, True)


async def test_claims_one_job_per_claim_of_limit_1_when_the_table_statistics_are_stale(
    db_url: str,
) -> None:
    """The statistics say one row, so the planner joins by a nested loop and runs the inner side
    of the join again for each job row."""
    claimers = 8
    with queue_tables(db_url) as tables:
        d, k = PostgresQueueDriver(tables.config), kind()
        ids = [await d.enqueue(k, {}, tenant_id=None)]
        with psycopg.connect(db_url, autocommit=True) as conn:
            conn.execute(f'ANALYZE "{tables.jobs}"'.encode())
        ids += [await d.enqueue(k, {}, tenant_id=None) for _ in range(claimers * 3)]
        claims = await asyncio.gather(*(d.claim([k], f"w{n}", 5_000, 1) for n in range(claimers)))
    taken = [job.id for claim in claims for job in claim]
    assert [len(claim) for claim in claims] == [1] * claimers
    assert (len(set(taken)), set(taken) <= set(ids)) == (claimers, True)


class DeleteCounter(psycopg.AsyncCursor[DictRow]):
    """A cursor that counts the DELETE statements that it runs."""

    deletes: ClassVar[int] = 0

    async def execute(self, query: Any, params: Any = None, **kwargs: Any) -> Self:
        text = query.as_string(self.connection) if isinstance(query, sql.Composable) else str(query)
        DeleteCounter.deletes += text.lstrip().upper().startswith("DELETE")
        return await super().execute(query, params, **kwargs)


async def test_prunes_5000_ended_jobs_in_chunks_of_1000() -> None:
    k = kind()
    old, before = datetime(2026, 2, 1, tzinfo=UTC), datetime(2026, 3, 1, tzinfo=UTC)
    with psycopg.connect(URL, autocommit=True) as conn:
        conn.execute(
            sql.SQL(
                "INSERT INTO {t} (kind, state, updated_at) SELECT %s, 'succeeded', %s"
                " FROM generate_series(1, 5000)"
            ).format(t=sql.Identifier(TABLE)),
            (k, old),
        )
        conn.execute(
            sql.SQL(
                "INSERT INTO {t} (kind, state, updated_at)"
                " VALUES (%s, 'queued', %s), (%s, 'dead', now())"
            ).format(t=sql.Identifier(TABLE)),
            (k, old, k),
        )

    async def connect() -> psycopg.AsyncConnection[DictRow]:
        conn = await psycopg.AsyncConnection.connect(URL, autocommit=True, row_factory=dict_row)
        conn.cursor_factory = DeleteCounter
        return conn

    DeleteCounter.deletes = 0
    d = PostgresQueueDriver({"url": URL, "table": TABLE}, connect)
    assert await d.prune(before) == 5_000
    # 5 full chunks, then one that finds no row and ends the run.
    assert DeleteCounter.deletes == 5_000 // CLEANUP_CHUNK + 1
    with psycopg.connect(URL, autocommit=True) as conn:
        left = conn.execute(
            sql.SQL("SELECT state FROM {t} WHERE kind = %s ORDER BY state").format(
                t=sql.Identifier(TABLE)
            ),
            (k,),
        ).fetchall()
    assert [row[0] for row in left] == ["dead", "queued"]
