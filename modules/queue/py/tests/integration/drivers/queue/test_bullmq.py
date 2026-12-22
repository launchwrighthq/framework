"""The ``bullmq`` driver on the worker database and the Redis of lw test: the queue contract on
Postgres rows, and the BullMQ wake messages. Each test uses its own key prefix."""

import asyncio
import logging
import subprocess
import sys
import threading
import uuid
from collections.abc import AsyncIterator, Awaitable, Callable, Iterator
from datetime import UTC, datetime, timedelta

import psycopg
import pytest
import sqlalchemy as sa
from launchwright.db import create_engine
from launchwright.kernel import LaunchwrightError
from launchwright.kernel.testing import contract_tests, redis_test_url
from launchwright.queue import (
    Backoff,
    BullMqQueueDriver,
    JobContext,
    QueueMetrics,
    SyncJobContext,
    SyncWorker,
    WaitFor,
    Worker,
    enqueue,
    enqueue_sync,
    job,
)
from launchwright.queue.testing import (
    QUEUE_AFFINITY_CONTRACT,
    QUEUE_CONTRACT,
    QUEUE_NOTIFY_CONTRACT,
    QUEUE_WAIT_CONTRACT,
    effects_table_sql,
    inbound_table_sql,
    jobs_table_sql,
)
from launchwright.testing import FakeClock
from redis import Redis as SyncRedis
from redis.asyncio import Redis
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Session
from sqlalchemy.pool import NullPool

from ....support.wake_queue import WakeQueue

URL = ""
"""The worker database of lw test. The module fixture ``jobs_table`` sets it."""
TABLE = f"lwq_bmq_{uuid.uuid4().hex[:10]}"
INBOUND = f"{TABLE}_inbound"
EFFECTS = f"{TABLE}_effects"
LANES = {"task": ["tenant.*"], "task-api": ["tenant.*[binding=api]"]}
NO_SERVER = "127.0.0.1:1"
"""A loopback port with no listener: a connect fails at once."""
LONG_POLL_MS = 3_600_000
"""A poll time that no test waits for: only a wake message ends the idle wait of a worker."""
CONTRACT_DRIVERS: list[BullMqQueueDriver] = []

type Make = Callable[..., BullMqQueueDriver]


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


def config(prefix: str, **changes: object) -> dict[str, object]:
    return {
        "url": redis_test_url(),
        "dbUrl": URL,
        "table": TABLE,
        "inboundTable": INBOUND,
        "effectsTable": EFFECTS,
        "prefix": prefix,
        "lanes": LANES,
        **changes,
    }


def new_prefix() -> str:
    return f"lwtest-{uuid.uuid4().hex[:10]}"


@pytest.fixture
def prefix() -> str:
    return new_prefix()


@pytest.fixture
async def make(prefix: str) -> AsyncIterator[Make]:
    """Builds drivers on the key prefix of the test, and closes them after it."""
    built: list[BullMqQueueDriver] = []

    def build(clock: FakeClock | None = None, **changes: object) -> BullMqQueueDriver:
        built.append(BullMqQueueDriver(config(prefix, **changes), clock=clock))
        return built[-1]

    yield build
    for one in built:
        await one.aclose()


@pytest.fixture
def driver(make: Make) -> BullMqQueueDriver:
    return make()


@pytest.fixture
async def redis() -> AsyncIterator[Redis]:
    client = Redis.from_url(redis_test_url(), decode_responses=True)
    yield client
    await client.aclose()


@pytest.fixture
def wakes(redis: Redis, prefix: str) -> WakeQueue:
    """The wake queue of lane ``default``."""
    return WakeQueue(redis, prefix)


@pytest.fixture
def session() -> Iterator[Session]:
    engine = sa.create_engine(URL.replace("postgresql://", "postgresql+psycopg://", 1))
    with Session(engine) as found:
        yield found
    engine.dispose()


@pytest.fixture
def cleanup() -> Iterator[list[Callable[[], object]]]:
    """Steps that run after the test, the last one first."""
    steps: list[Callable[[], object]] = []
    yield steps
    for step in reversed(steps):
        step()


@pytest.fixture(autouse=True)
def close_contract_drivers() -> Iterator[None]:
    yield
    while CONTRACT_DRIVERS:
        CONTRACT_DRIVERS.pop().close()


def contract_driver() -> BullMqQueueDriver:
    CONTRACT_DRIVERS.append(BullMqQueueDriver(config(new_prefix())))
    return CONTRACT_DRIVERS[-1]


def kind(lane: str = "mail") -> str:
    return f"{lane}.k{uuid.uuid4().hex[:10]}"


async def until(check: Callable[[], Awaitable[bool]]) -> None:
    """Give the event loop its turn until ``check`` is true. The hang guard of the runner ends
    a wait that never is."""
    while not await check():
        await asyncio.sleep(0)


async def row(d: BullMqQueueDriver, job_id: str) -> dict[str, object]:
    found = await d.state(job_id)
    assert found is not None
    return found


test_bullmq_contract = contract_tests(QUEUE_CONTRACT, contract_driver)
test_bullmq_wait_contract = contract_tests(QUEUE_WAIT_CONTRACT, contract_driver)
test_bullmq_affinity_contract = contract_tests(QUEUE_AFFINITY_CONTRACT, contract_driver)
test_bullmq_notify_contract = contract_tests(QUEUE_NOTIFY_CONTRACT, contract_driver)


async def test_adds_one_wake_message_for_a_due_job_and_none_for_a_later_one(
    driver: BullMqQueueDriver, wakes: WakeQueue
) -> None:
    k = kind()
    job_id = await driver.enqueue(k, {"to": "a"}, tenant_id=None)
    later = datetime.now(UTC) + timedelta(hours=1)
    await driver.enqueue(k, {}, tenant_id=None, run_at=later)
    message_id = f"{job_id}.0"
    assert await wakes.waiting() == [message_id]
    message = await wakes.message(message_id)
    assert (message["name"], message["data"]) == (
        k,
        {"id": job_id, "generation": 0, "kind": k},
    )
    assert message["opts"] == {
        "jobId": message_id,
        "attempts": 1,
        "removeOnComplete": True,
        "removeOnFail": True,
    }
    assert (message["delay"], message["priority"]) == ("0", "0")


async def test_sends_the_wake_to_the_lane_of_the_kind_and_the_payload(
    driver: BullMqQueueDriver, redis: Redis, prefix: str
) -> None:
    k, other = kind("tenant"), kind()
    task = await driver.enqueue(k, {"binding": "web"}, tenant_id=None)
    api = await driver.enqueue(k, {"binding": "api"}, tenant_id=None)
    plain = await driver.enqueue(other, {}, tenant_id=None)
    lanes = ("task", "task-api", "default")
    sent = {lane: await WakeQueue(redis, prefix, lane).waiting() for lane in lanes}
    assert sent == {"task": [f"{task}.0"], "task-api": [f"{api}.0"], "default": [f"{plain}.0"]}


async def test_sends_no_wake_for_a_poll_only_kind_and_claims_it_by_poll(
    make: Make, wakes: WakeQueue
) -> None:
    d = make(pollOnly=["gpu.*"])
    gpu, other = kind("gpu"), kind()
    gpu_id = await d.enqueue(gpu, {}, tenant_id=None)
    other_id = await d.enqueue(other, {}, tenant_id=None)
    [claimed] = await d.claim([gpu], "w1", 5_000, 1)
    assert (claimed.id, await wakes.waiting()) == (gpu_id, [f"{other_id}.0"])


async def test_claims_the_job_of_a_wake_message_and_removes_the_message(
    driver: BullMqQueueDriver, wakes: WakeQueue
) -> None:
    k = kind()
    assert await driver.wait_job(None, [k], "w1", 5_000, 0) is None
    job_id = await driver.enqueue(k, {}, tenant_id=None)
    found = await driver.wait_job(["default"], [k], "w1", 5_000, 0)
    assert found is not None
    assert (found.id, found.attempts) == (job_id, 1)
    assert (await wakes.waiting(), await wakes.active(), await wakes.message(f"{job_id}.0")) == (
        [],
        [],
        {},
    )


async def test_runs_a_job_on_an_idle_worker_before_its_poll_time_ends(
    make: Make, wakes: WakeQueue
) -> None:
    producer, consumer = make(), make()
    k = kind()
    ran: list[str] = []
    stop = asyncio.Event()

    @job(k)
    async def handle(_payload: dict[str, object], ctx: JobContext) -> None:
        ran.append(ctx.id)
        stop.set()

    running = asyncio.create_task(
        Worker(consumer, [handle], concurrency=1, poll_ms=LONG_POLL_MS).run(stop)
    )
    # The first read of the wake queues runs a stalled check: the worker is idle then.
    await until(wakes.checked)
    job_id = await producer.enqueue(k, {}, tenant_id=None)
    await running
    assert ran == [job_id]


async def test_runs_a_job_whose_wake_message_is_lost_through_the_claim_poll(
    driver: BullMqQueueDriver, wakes: WakeQueue
) -> None:
    k = kind()
    ran: list[str] = []
    stop = asyncio.Event()

    @job(k)
    async def handle(_payload: dict[str, object], ctx: JobContext) -> None:
        ran.append(ctx.id)
        stop.set()

    job_id = await driver.enqueue(k, {}, tenant_id=None)
    await wakes.drop()
    await Worker(driver, [handle], concurrency=1).run(stop)
    assert (ran, await wakes.waiting()) == ([job_id], [])


async def test_keeps_the_saved_job_when_redis_is_down(
    make: Make, caplog: pytest.LogCaptureFixture
) -> None:
    d = make(url=f"redis://{NO_SERVER}/0")
    k = kind()
    with caplog.at_level(logging.WARNING, logger="launchwright.queue.bullmq"):
        job_id = await d.enqueue(k, {}, tenant_id=None)
    found = await row(d, job_id)
    warnings = [r.getMessage() for r in caplog.records]
    assert (found["state"], len(warnings)) == ("queued", 1)
    assert warnings[0].startswith(f"queue.bullmq.publish_failed id={job_id}")


async def test_sends_no_wake_for_the_stalled_interval_after_a_failed_send(
    make: Make, clock: FakeClock, caplog: pytest.LogCaptureFixture
) -> None:
    d = make(clock, url=f"redis://{NO_SERVER}/0")
    k = kind()
    with caplog.at_level(logging.WARNING, logger="launchwright.queue.bullmq"):
        ids = [await d.enqueue(k, {}, tenant_id=None) for _ in range(2)]
        await clock.advance(d.bullmq.stalled_interval_ms / 1000)
        ids.append(await d.enqueue(k, {}, tenant_id=None))
    warnings = [r.getMessage() for r in caplog.records]
    assert [w.split(":")[0] for w in warnings] == [
        f"queue.bullmq.publish_failed id={job_id}" for job_id in ids
    ]
    assert ["queue.bullmq.down" in w for w in warnings] == [False, True, False]


async def test_raises_a_consume_error_when_redis_is_down(make: Make) -> None:
    d = make(url=f"redis://{NO_SERVER}/0")
    with pytest.raises(LaunchwrightError) as caught:
        await d.wait_job(["task"], [], "w1", 5_000, 0)
    assert (caught.value.code, caught.value.context) == (
        "queue.bullmq.consume",
        {"queues": ["wake-task"]},
    )


async def test_removes_a_wake_whose_generation_is_older_than_the_row(
    driver: BullMqQueueDriver, wakes: WakeQueue
) -> None:
    k = kind()
    job_id = await driver.enqueue(k, {}, tenant_id=None)
    [claimed] = await driver.claim([k], "w1", 5_000, 1)
    await driver.fail(claimed.id, "Error: x", datetime.now(UTC) - timedelta(seconds=1), "w1")
    assert await driver.wait_job(None, [k], "w2", 5_000, 0) is None
    found = await row(driver, job_id)
    assert (found["state"], found["generation"], found["attempts"]) == ("failed", 1, 1)
    assert (await wakes.waiting(), await wakes.active(), await wakes.message(f"{job_id}.0")) == (
        [],
        [],
        {},
    )


async def test_puts_the_wake_of_another_kind_behind_the_other_messages_of_its_lane(
    driver: BullMqQueueDriver, wakes: WakeQueue
) -> None:
    mine, other = kind(), kind()
    theirs = await driver.enqueue(other, {}, tenant_id=None)
    own = await driver.enqueue(mine, {}, tenant_id=None)
    assert await driver.wait_job(None, [mine], "w1", 5_000, 0) is None
    assert (await wakes.waiting(), await wakes.active()) == ([f"{own}.0", f"{theirs}.0"], [])
    found = await driver.wait_job(None, [mine], "w1", 5_000, 0)
    assert found is not None
    assert (found.id, await wakes.waiting()) == (own, [f"{theirs}.0"])


async def test_reads_past_a_backlog_of_wakes_of_another_kind_in_one_wait(
    driver: BullMqQueueDriver, wakes: WakeQueue
) -> None:
    mine, other = kind(), kind()
    for _ in range(20):
        await driver.enqueue(other, {}, tenant_id=None)
    own = await driver.enqueue(mine, {}, tenant_id=None)
    # With a sleep of pollSliceMs (100) after each wake, the 20 wakes take 2 seconds.
    found = await driver.wait_job(None, [mine], "w1", 5_000, 1.5)
    assert found is not None
    assert (found.id, len(await wakes.waiting())) == (own, 20)


async def test_removes_a_wake_with_no_kind_whose_job_is_of_another_kind(
    driver: BullMqQueueDriver, wakes: WakeQueue
) -> None:
    job_id = await driver.enqueue(kind(), {}, tenant_id=None)
    await wakes.drop()
    await wakes.add("mail.old", {"id": job_id, "generation": 0}, f"{job_id}.0")
    assert await driver.wait_job(None, [kind()], "w1", 5_000, 0) is None
    assert (await wakes.waiting(), await wakes.active()) == ([], [])
    assert (await row(driver, job_id))["state"] == "queued"


async def test_removes_a_poison_message_and_logs_it(
    driver: BullMqQueueDriver, wakes: WakeQueue, caplog: pytest.LogCaptureFixture
) -> None:
    await wakes.add("mail.send", {"job": "not a wake"}, "poison-1")
    with caplog.at_level(logging.WARNING, logger="launchwright.queue.bullmq"):
        assert await driver.wait_job(None, [], "w1", 5_000, 0) is None
    assert [r.getMessage() for r in caplog.records] == [
        "queue.bullmq.poison queue=wake-default message=poison-1: the message is removed"
    ]
    assert (await wakes.waiting(), await wakes.active(), await wakes.message("poison-1")) == (
        [],
        [],
        {},
    )


async def test_gives_the_message_back_when_the_claim_fails(make: Make, wakes: WakeQueue) -> None:
    broken = make(dbUrl=f"postgresql://nobody@{NO_SERVER}/none")
    job_id = str(uuid.uuid4())
    await wakes.add("mail.send", {"id": job_id, "generation": 0}, f"{job_id}.0")
    with pytest.raises(LaunchwrightError) as caught:
        await broken.wait_job(None, ["mail.send"], "w1", 5_000, 0)
    cause = caught.value.__cause__
    assert isinstance(cause, LaunchwrightError)
    assert (caught.value.code, cause.code) == ("queue.bullmq.claim", "queue.postgres.connect")
    assert (await wakes.waiting(), await wakes.active()) == ([f"{job_id}.0"], [])


async def test_returns_the_message_of_a_dead_taker_to_wait_at_the_stalled_check(
    make: Make, wakes: WakeQueue, clock: FakeClock
) -> None:
    d = make(clock)
    k = kind()
    job_id = await d.enqueue(k, {}, tenant_id=None)
    message_id = await wakes.take_and_die()
    # The first check marks the active message, and the next one finds it without a lock.
    assert await d.wait_job(None, [k], "w1", 5_000, 0) is None
    assert (await wakes.waiting(), await wakes.active()) == ([], [message_id])
    await clock.advance(d.bullmq.stalled_interval_ms / 1000)
    await wakes.allow_check()
    found = await d.wait_job(None, [k], "w1", 5_000, 0)
    assert found is not None
    assert (found.id, await wakes.active(), await wakes.message(message_id)) == (job_id, [], {})


async def test_checks_for_stalled_messages_once_per_interval(
    make: Make, wakes: WakeQueue, clock: FakeClock
) -> None:
    d = make(clock)
    assert await d.wait_job(None, [], "w1", 5_000, 0) is None
    await wakes.allow_check()
    assert await d.wait_job(None, [], "w1", 5_000, 0) is None
    early = await wakes.checked()
    await clock.advance(d.bullmq.stalled_interval_ms / 1000)
    assert await d.wait_job(None, [], "w1", 5_000, 0) is None
    assert (early, await wakes.checked()) == (False, True)


async def test_removes_a_message_after_its_second_stall_and_claims_nothing(
    make: Make, wakes: WakeQueue, clock: FakeClock
) -> None:
    d = make(clock)
    k = kind()
    job_id = await d.enqueue(k, {}, tenant_id=None)
    message_id = await wakes.take_and_die()
    await wakes.stalled_check()
    await wakes.stalled_check()
    assert await wakes.waiting() == [message_id]
    await wakes.take_and_die()
    await wakes.allow_check()
    assert await d.wait_job(None, [k], "w1", 5_000, 0) is None
    await clock.advance(d.bullmq.stalled_interval_ms / 1000)
    await wakes.allow_check()
    assert await d.wait_job(None, [k], "w1", 5_000, 0) is None
    found = await row(d, job_id)
    assert (found["state"], found["attempts"]) == ("queued", 0)
    assert (await wakes.waiting(), await wakes.active(), await wakes.message(message_id)) == (
        [],
        [],
        {},
    )


async def test_returns_a_message_to_wait_for_each_stall_up_to_max_stalls(
    make: Make, wakes: WakeQueue, clock: FakeClock
) -> None:
    d = make(clock, maxStalls=2)
    k = kind()
    job_id = await d.enqueue(k, {}, tenant_id=None)
    message_id = await wakes.take_and_die()
    await wakes.stalled_check(2)
    await wakes.stalled_check(2)
    assert await wakes.waiting() == [message_id]
    await wakes.take_and_die()
    await wakes.allow_check()
    assert await d.wait_job(None, [k], "w1", 5_000, 0) is None
    await clock.advance(d.bullmq.stalled_interval_ms / 1000)
    await wakes.allow_check()
    found = await d.wait_job(None, [k], "w1", 5_000, 0)
    assert found is not None
    assert found.id == job_id


@pytest.fixture
async def pattern(driver: BullMqQueueDriver) -> AsyncIterator[str]:
    """A kind pattern of this test only; its pause goes after the test."""
    found = f"pause.k{uuid.uuid4().hex[:8]}.*"
    yield found
    await driver.unpause_kind(found)


async def test_stops_the_claim_of_a_paused_kind(driver: BullMqQueueDriver, pattern: str) -> None:
    k = pattern.replace("*", "send")
    job_id = await driver.enqueue(k, {}, tenant_id=None)
    await driver.pause_kind(pattern, "operator-1", "broken provider")
    paused = (await driver.wait_job(None, [k], "w1", 5_000, 0), await driver.claim([k], "w1", 1, 1))
    await driver.unpause_kind(pattern)
    [claimed] = await driver.claim([k], "w1", 5_000, 1)
    assert (paused, claimed.id) == ((None, []), job_id)


async def test_cancels_a_queued_job_and_replays_a_dead_one(
    driver: BullMqQueueDriver, wakes: WakeQueue
) -> None:
    k = kind()
    queued = await driver.enqueue(k, {}, tenant_id=None)
    assert await driver.cancel(queued) == "cancelled"
    dead = await driver.enqueue(k, {}, tenant_id=None)
    [claimed] = await driver.claim([k], "w1", 5_000, 1)
    await driver.fail(claimed.id, "Error: x", None, "w1")
    [letter] = [d for d in await driver.dead_letters(1_000) if d.id == dead]
    await driver.replay(dead)
    found = await row(driver, dead)
    assert ((await row(driver, queued))["state"], letter.last_error) == ("cancelled", "Error: x")
    assert (found["state"], found["attempts"], found["generation"]) == ("queued", 0, 1)
    assert f"{dead}.1" in await wakes.waiting()


async def test_counts_the_ready_and_the_dead_jobs_of_a_kind(driver: BullMqQueueDriver) -> None:
    k = kind()
    await driver.enqueue(k, {}, tenant_id=None)
    [claimed] = await driver.claim([k], "w1", 5_000, 1)
    await driver.fail(claimed.id, "Error: x", None, "w1")
    await driver.enqueue(k, {}, tenant_id=None)
    [stats] = [s for s in await driver.stats() if s.kind == k]
    assert (stats.depth, stats.dead) == (1, 1)


class Sink:
    def __init__(self) -> None:
        self.samples: list[tuple[str, float, dict[str, str] | None]] = []

    def gauge(self, name: str, value: float, tags: dict[str, str] | None = None) -> None:
        self.samples.append((name, value, tags))


async def test_sends_the_queue_gauges_of_a_kind(driver: BullMqQueueDriver) -> None:
    k = kind()
    await driver.enqueue(k, {}, tenant_id=None)
    sink = Sink()
    sent = await QueueMetrics(driver, lambda: [k], sink).send()
    mine = [(name, tags) for name, _, tags in sink.samples if tags == {"queue": k}]
    assert [(s.depth, s.dead) for s in sent if s.kind == k] == [(1, 0)]
    assert mine == [
        ("queue.depth", {"queue": k}),
        ("queue.oldest.age.seconds", {"queue": k}),
        ("queue.dead", {"queue": k}),
    ]


async def test_keeps_the_saved_state_of_a_handler_for_its_retry(
    driver: BullMqQueueDriver,
) -> None:
    k = kind()
    seen: list[object] = []
    stop = asyncio.Event()

    @job(k)
    async def handle(_payload: dict[str, object], ctx: JobContext) -> None:
        seen.append(ctx.state)
        if ctx.attempts == 1:
            await ctx.save_state({"step": 1})
            raise RuntimeError("the first run fails")
        stop.set()

    await driver.enqueue(k, {}, tenant_id=None)
    await Worker(driver, [handle], concurrency=1, poll_ms=20, backoff=Backoff(1, 1)).run(stop)
    assert seen == [None, {"step": 1}]


async def test_claims_a_job_with_an_affinity_through_its_wake_message(
    driver: BullMqQueueDriver,
) -> None:
    k = kind()
    job_id = await driver.enqueue(k, {}, tenant_id=None, affinity="host-1")
    found = await driver.wait_job(None, [k], "w1", 5_000, 0, affinity=["host-1"])
    assert found is not None
    assert (found.id, found.affinity) == (job_id, "host-1")


async def test_runs_a_waiting_job_again_when_its_event_resumes_it(
    driver: BullMqQueueDriver,
) -> None:
    k = kind()
    event = f"render:{uuid.uuid4().hex[:8]}"
    runs: list[int] = []
    stop = asyncio.Event()

    @job(k)
    async def handle(_payload: dict[str, object], ctx: JobContext) -> None:
        runs.append(ctx.attempts)
        if len(runs) == 1:
            raise WaitFor(event)
        stop.set()

    async def waiting() -> bool:
        return (await row(driver, job_id))["state"] == "waiting"

    job_id = await driver.enqueue(k, {}, tenant_id=None)
    running = asyncio.create_task(Worker(driver, [handle], concurrency=1, poll_ms=20).run(stop))
    await until(waiting)
    assert await driver.resume(event) == 1
    await running
    assert (runs, (await row(driver, job_id))["state"]) == ([1, 1], "succeeded")


async def test_writes_the_row_of_a_sync_writer_in_its_transaction_and_wakes_after_the_commit(
    driver: BullMqQueueDriver, wakes: WakeQueue, session: Session
) -> None:
    # The writer runs on a thread with no event loop, as a sync app does.
    k = kind()
    job_id = await asyncio.to_thread(
        enqueue_sync, session, k, {}, driver=driver, wake=driver.publish_wake
    )
    before = (await driver.state(job_id), await wakes.waiting())
    await asyncio.to_thread(session.commit)
    assert before == (None, [])
    assert ((await row(driver, job_id))["kind"], await wakes.waiting()) == (k, [f"{job_id}.0"])


async def test_leaves_no_row_and_no_wake_message_after_a_rollback(
    driver: BullMqQueueDriver, wakes: WakeQueue, session: Session
) -> None:
    job_id = enqueue_sync(session, kind(), {}, driver=driver, wake=driver.publish_wake)
    session.rollback()
    session.commit()
    assert (await driver.state(job_id), await wakes.waiting()) == (None, [])


async def test_refuses_the_wake_of_a_sync_commit_inside_an_event_loop(
    driver: BullMqQueueDriver, wakes: WakeQueue, session: Session, caplog: pytest.LogCaptureFixture
) -> None:
    # A blocking send would stop the event loop for the Redis timeouts, so the commit logs the
    # refusal and the poll finds the job.
    job_id = enqueue_sync(session, kind(), {}, driver=driver, wake=driver.publish_wake)
    with caplog.at_level(logging.WARNING, logger="launchwright.queue"):
        session.commit()
    assert (await row(driver, job_id))["state"] == "queued"
    assert await wakes.waiting() == []
    assert "queue.bullmq.loop" in caplog.text


async def test_sends_the_wake_of_an_async_writer_after_the_commit(
    driver: BullMqQueueDriver, wakes: WakeQueue
) -> None:
    async def woken() -> bool:
        return await wakes.waiting() == [f"{job_id}.0"]

    engine = create_engine(URL, poolclass=NullPool)
    try:
        async with AsyncSession(engine) as writer:
            job_id = await enqueue(writer, kind(), {}, driver=driver, wake=driver.wake)
            before = await wakes.waiting()
            await writer.commit()
        await until(woken)
    finally:
        await engine.dispose()
    assert (before, (await row(driver, job_id))["state"]) == ([], "queued")


def test_runs_the_job_of_a_sync_writer_on_an_idle_sync_worker(
    prefix: str, session: Session, cleanup: list[Callable[[], object]]
) -> None:
    # No thread of this test runs an event loop but the runner of the worker: the writer sends
    # its wake from this thread, and the worker reads it on its runner loop.
    d = BullMqQueueDriver(config(prefix))
    k = kind()
    ran: list[str] = []

    @job(k)
    def handle(_payload: dict[str, object], ctx: SyncJobContext) -> None:
        ran.append(ctx.id)
        worker.stop()

    worker = SyncWorker(d, [handle], poll_ms=LONG_POLL_MS, heartbeat_ms=None)
    client = SyncRedis.from_url(redis_test_url())
    cleanup.extend([client.close, worker.close, lambda: worker.runner.run(d.aclose())])
    loop = threading.Thread(target=worker.run, kwargs={"signals": False})
    loop.start()
    while not client.exists(f"{prefix}:wake-default:stalled-check"):
        continue
    job_id = enqueue_sync(session, k, {}, driver=d, wake=d.publish_wake)
    session.commit()
    loop.join()
    assert ran == [job_id]


async def test_writes_no_key_of_a_queue_per_kind_and_no_dead_letter_queue(
    driver: BullMqQueueDriver, wakes: WakeQueue
) -> None:
    k = kind()
    await driver.enqueue(k, {}, tenant_id=None)
    ran = await driver.wait_job(None, [k], "w1", 5_000, 0)
    assert ran is not None
    await driver.complete(ran.id, "w1")
    await driver.enqueue(k, {}, tenant_id=None)
    [dead] = await driver.claim([k], "w1", 5_000, 1)
    await driver.fail(dead.id, "Error: x", None, "w1")
    assert await wakes.queues() == {"wake-default", "wake-task", "wake-task-api"}


def test_imports_no_bullmq_and_no_redis_before_the_first_wake_call() -> None:
    script = (
        "import sys\n"
        "from launchwright.queue import QueueManager\n"
        "QueueManager({'default': 'fake'}).driver()\n"
        "drivers = {'bullmq': {'url': 'redis://h', 'dbUrl': 'postgresql://h/d'}}\n"
        "QueueManager({'default': 'bullmq', 'drivers': drivers}).driver()\n"
        "print('bullmq' in sys.modules, 'redis' in sys.modules)\n"
    )
    found = subprocess.run(
        [sys.executable, "-c", script], capture_output=True, text=True, check=True
    )
    assert found.stdout.strip() == "False False"
