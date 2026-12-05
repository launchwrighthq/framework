"""The effect checks on Postgres, through the async ``Worker`` and the ``SyncWorker``
(Python parity)."""

from __future__ import annotations

import asyncio
import uuid
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from typing import Any

import psycopg
import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.queue import (
    Backoff,
    Done,
    Effect,
    JobDef,
    NotDone,
    PostgresEffectStore,
    PostgresQueueDriver,
    Reconciled,
    Reconciler,
    SyncWorker,
    SyncWorkerOptions,
    Worker,
    WorkerOptions,
    job,
    reconciler,
    settled_event,
)
from launchwright.queue.testing import effects_table_sql, inbound_table_sql, jobs_table_sql

FORMS = ["async", "sync"]
FAST = Backoff(1, 1)


class Unclear(Exception):
    """A timeout: the provider may have acted."""


@dataclass
class Provider:
    keys: list[str] = field(default_factory=list)
    fail: list[BaseException] = field(default_factory=list)

    def send(self, key: str) -> dict[str, str]:
        self.keys.append(key)
        if self.fail:
            raise self.fail.pop(0)
        return {"id": f"r-{len(self.keys)}"}


@dataclass
class Queue:
    """One job table set and a runner of one worker form."""

    url: str
    table: str
    form: str
    workers: list[SyncWorker] = field(default_factory=list)

    @property
    def driver(self) -> PostgresQueueDriver:
        return PostgresQueueDriver(
            {
                "url": self.url,
                "table": self.table,
                "inboundTable": f"{self.table}_in",
                "effectsTable": f"{self.table}_fx",
            }
        )

    @property
    def store(self) -> PostgresEffectStore:
        return PostgresEffectStore(self.driver.config)

    async def run_once(self, definition: JobDef, **options: Any) -> int:
        if self.form == "async":
            worker = Worker(self.driver, [definition], WorkerOptions(concurrency=1, **options))
            return await worker.run_once()
        worker = SyncWorker(self.driver, [definition], SyncWorkerOptions(**options))
        self.workers.append(worker)
        return await asyncio.to_thread(worker.run_once)

    async def sweep(self, definition: JobDef) -> int:
        if self.form == "async":
            return await Worker(self.driver, [definition]).sweep()
        worker = SyncWorker(self.driver, [definition])
        self.workers.append(worker)
        return await asyncio.to_thread(worker.sweep)

    async def lose_lease(self, definition: JobDef) -> None:
        """Claim the job as a worker that then stops, end its lease, and sweep."""
        [claimed] = await self.driver.claim([definition.kind], "w-gone", 5_000, 1)
        expire = (
            f'UPDATE "{self.table}" SET lease_until = now() - interval \'1 second\''
            " WHERE id = %s"
        )
        async with await psycopg.AsyncConnection.connect(self.url, autocommit=True) as conn:
            await conn.execute(expire.encode(), (claimed.id,))
        assert await self.sweep(definition) == 1

    async def effects(self) -> list[Effect]:
        async with await psycopg.AsyncConnection.connect(self.url) as conn:
            query = f'SELECT id FROM "{self.table}_fx" ORDER BY created_at'
            rows = await (await conn.execute(query.encode())).fetchall()
        found = [await self.store.row(str(r[0])) for r in rows]
        return [e for e in found if e is not None]

    async def job(self, job_id: str) -> dict[str, Any]:
        row = await self.driver.state(job_id)
        assert row is not None
        return row


@pytest.fixture(params=FORMS)
async def queue(request: pytest.FixtureRequest, db_url: str) -> AsyncIterator[Queue]:
    table = f"lwq_fx_{uuid.uuid4().hex[:10]}"
    ddl = [
        *jobs_table_sql(table),
        *inbound_table_sql(f"{table}_in"),
        *effects_table_sql(f"{table}_fx"),
    ]
    with psycopg.connect(db_url, autocommit=True) as conn:
        for statement in ddl:
            conn.execute(statement.encode())
    found = Queue(db_url, table, request.param)
    yield found
    for worker in found.workers:
        worker.close()
    with psycopg.connect(db_url, autocommit=True) as conn:
        conn.execute(f'DROP TABLE "{table}", "{table}_in", "{table}_fx"'.encode())


def send_job(
    queue: Queue, provider: Provider, *, crash_once: bool = False, **options: Any
) -> JobDef:
    """``report.send`` in the form of ``queue``: one effect, then an optional crash."""
    runs: list[int] = []

    def after(sent: Any) -> Any:
        runs.append(1)
        if crash_once and len(runs) == 1:
            raise RuntimeError("crash after the send")
        return sent

    if queue.form == "async":

        async def handle(p: dict[str, Any], ctx: Any) -> Any:
            return after(await ctx.effect("report.push", p["key"], provider.send, **options))

        return job("report.send", backoff=FAST)(handle)

    def handle_sync(p: dict[str, Any], ctx: Any) -> Any:
        return after(ctx.effect("report.push", p["key"], provider.send, **options))

    return job("report.send", backoff=FAST)(handle_sync)


async def until_claimed(queue: Queue, definition: JobDef) -> None:
    for _ in range(200):
        if await queue.run_once(definition) == 1:
            return
    raise AssertionError("no job became due")


async def test_runs_a_confirmed_effect_once_when_the_handler_fails_after_it(queue: Queue) -> None:
    provider = Provider()
    definition = send_job(queue, provider, crash_once=True)
    job_id = await queue.driver.enqueue("report.send", {"key": "a"}, tenant_id=None)
    await until_claimed(queue, definition)
    await until_claimed(queue, definition)
    [effect] = await queue.effects()
    row = await queue.job(job_id)
    assert (effect.state, effect.calls, provider.keys) == ("confirmed", 1, ["a"])
    assert (row["state"], row["result"]) == ("succeeded", {"id": "r-1"})


async def test_moves_a_timeout_to_uncertain_and_waits_with_no_second_call(queue: Queue) -> None:
    provider = Provider(fail=[Unclear("read timeout")])
    definition = send_job(queue, provider)
    job_id = await queue.driver.enqueue("report.send", {"key": "b"}, tenant_id=None)
    await until_claimed(queue, definition)
    [effect] = await queue.effects()
    row = await queue.job(job_id)
    assert (effect.state, row["state"], row["lease_owner"]) == (
        "uncertain",
        "waiting",
        settled_event(effect.id),
    )
    assert await queue.run_once(definition) == 0
    assert provider.keys == ["b"]


async def test_resumes_the_job_with_the_saved_result_after_a_done_check(queue: Queue) -> None:
    provider = Provider(fail=[Unclear("read timeout")])
    definition = send_job(queue, provider)
    job_id = await queue.driver.enqueue("report.send", {"key": "c"}, tenant_id=None)
    await until_claimed(queue, definition)

    @reconciler("report.push")
    def found(effect: Effect) -> Reconciled:
        return Done({"id": "found"})

    assert await Reconciler(queue.store, queue.driver.resume, [found]).run_once() == 1
    await until_claimed(queue, definition)
    row = await queue.job(job_id)
    assert (row["state"], row["result"], provider.keys) == ("succeeded", {"id": "found"}, ["c"])


async def test_calls_once_more_after_a_not_done_check(queue: Queue) -> None:
    provider = Provider(fail=[Unclear("read timeout")])
    definition = send_job(queue, provider)
    job_id = await queue.driver.enqueue("report.send", {"key": "d"}, tenant_id=None)
    await until_claimed(queue, definition)

    @reconciler("report.push")
    def missing(effect: Effect) -> Reconciled:
        return NotDone()

    await Reconciler(queue.store, queue.driver.resume, [missing]).run_once()
    await until_claimed(queue, definition)
    [effect] = await queue.effects()
    assert ((await queue.job(job_id))["result"], provider.keys) == ({"id": "r-2"}, ["d", "d"])
    assert (effect.state, effect.calls) == ("confirmed", 2)


async def test_calls_an_idempotent_effect_again_with_the_same_key(queue: Queue) -> None:
    provider = Provider(fail=[Unclear("reset")])
    definition = send_job(queue, provider, policy="idempotent")
    job_id = await queue.driver.enqueue("report.send", {"key": "e"}, tenant_id=None)
    await until_claimed(queue, definition)
    await until_claimed(queue, definition)
    assert ((await queue.job(job_id))["state"], provider.keys) == ("succeeded", ["e", "e"])


async def test_makes_one_call_for_two_jobs_with_one_effect_key(queue: Queue) -> None:
    provider = Provider()
    definition = send_job(queue, provider)
    first = await queue.driver.enqueue("report.send", {"key": "same"}, tenant_id=None)
    second = await queue.driver.enqueue("report.send", {"key": "same"}, tenant_id=None)
    await until_claimed(queue, definition)
    await until_claimed(queue, definition)
    results = [(await queue.job(j))["result"] for j in (first, second)]
    assert (results, provider.keys) == ([{"id": "r-1"}, {"id": "r-1"}], ["same"])


async def test_stops_a_worker_whose_lease_the_sweeper_expired(queue: Queue) -> None:
    provider = Provider()
    codes: list[str] = []
    expire = (
        f'UPDATE "{queue.table}" SET lease_until = now() - interval \'1 second\''
        " WHERE state = 'running'"
    )

    def lose_lease() -> None:
        with psycopg.connect(queue.url, autocommit=True) as conn:
            conn.execute(expire.encode())
        asyncio.run(queue.driver.sweep())

    if queue.form == "async":

        async def handle(p: dict[str, Any], ctx: Any) -> None:
            await asyncio.to_thread(lose_lease)
            try:
                await ctx.effect("report.push", "f", provider.send)
            except LaunchwrightError as error:
                codes.append(error.code)
                raise

        definition = job("report.fenced")(handle)
    else:

        def handle_sync(p: dict[str, Any], ctx: Any) -> None:
            lose_lease()
            try:
                ctx.effect("report.push", "f", provider.send)
            except LaunchwrightError as error:
                codes.append(error.code)
                raise

        definition = job("report.fenced")(handle_sync)

    job_id = await queue.driver.enqueue("report.fenced", {}, tenant_id=None)
    await queue.run_once(definition, heartbeat_ms=3_600_000)
    row = await queue.job(job_id)
    assert (codes, provider.keys, await queue.effects()) == (["queue.lease.lost"], [], [])
    assert (row["state"], row["attempts"], row["lease_losses"]) == ("queued", 0, 1)


def idle_job(queue: Queue, kind: str, **options: Any) -> JobDef:
    """A job of ``kind`` in the form of ``queue`` that does nothing."""
    if queue.form == "async":

        async def handle(p: dict[str, Any], ctx: Any) -> None:
            return None

        return job(kind, **options)(handle)

    def handle_sync(p: dict[str, Any], ctx: Any) -> None:
        return None

    return job(kind, **options)(handle_sync)


async def test_escalates_an_uncertain_effect_that_no_pass_checked_for_orphan_seconds(
    queue: Queue,
) -> None:
    provider = Provider(fail=[Unclear("read timeout")])
    definition = send_job(queue, provider)
    job_id = await queue.driver.enqueue("report.send", {"key": "g"}, tenant_id=None)
    await until_claimed(queue, definition)
    assert await Reconciler(queue.store, queue.driver.resume, []).run_once() == 0
    backdate = f"UPDATE \"{queue.table}_fx\" SET next_check_at = now() - interval '1 hour'"
    async with await psycopg.AsyncConnection.connect(queue.url, autocommit=True) as conn:
        await conn.execute(backdate.encode())
    assert await Reconciler(queue.store, queue.driver.resume, []).run_once() == 1
    [effect] = await queue.effects()
    assert (effect.state, effect.checks, effect.next_check_at) == ("uncertain", 1, None)
    assert (await queue.job(job_id))["state"] == "waiting"
    assert await Reconciler(queue.store, queue.driver.resume, []).run_once() == 0


async def test_gives_the_attempt_back_on_a_lease_loss_and_holds_a_hold_kind(
    queue: Queue,
) -> None:
    definition = idle_job(queue, "report.held", on_lease_loss="hold", max_lease_losses=2)
    job_id = await queue.driver.enqueue("report.held", {}, tenant_id=None)
    await queue.lose_lease(definition)
    held = await queue.job(job_id)
    assert (held["state"], held["lease_owner"], held["attempts"], held["lease_losses"]) == (
        "waiting",
        f"job.held:{job_id}",
        0,
        1,
    )
    assert await queue.driver.resume(f"job.held:{job_id}") == 1
    await queue.lose_lease(definition)
    dead = await queue.job(job_id)
    assert (dead["state"], dead["last_error"]) == ("dead", "lease lost 2 times")
