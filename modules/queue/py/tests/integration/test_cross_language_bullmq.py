"""The TS and the Python ``bullmq`` drivers on one set of job tables in the worker database and
on the Redis of lw test. The TS half runs in ``ts-bullmq.mts``, which also creates the tables.
Each test uses its own key prefix and its own job kind."""

import asyncio
import json
import subprocess
import uuid
from collections.abc import AsyncIterator, Callable, Iterator
from pathlib import Path
from typing import Any

import psycopg
import pytest
from launchwright.kernel.testing import redis_test_url
from launchwright.queue import BullMqQueueDriver, JobContext, Wake, Worker, job
from pydantic import BaseModel
from redis.asyncio import Redis

from ..support.wake_queue import WakeQueue

ROOT = Path(__file__).parents[5]
SCRIPT = ROOT / "modules" / "queue" / "ts" / "tests" / "support" / "ts-bullmq.mts"
TENANT = "0190f0f0-0000-7000-8000-0000000000ee"
SUFFIX = uuid.uuid4().hex[:12]
TABLES = ("jobs", "effects", "pauses", "outbox_deliveries", "outbox", "inbound", "schedules")
LONG_POLL_MS = 3_600_000
"""A poll time that no test waits for: only a wake message ends the idle wait of a worker."""
TAKE_MS = "5000"
"""How long the TS driver reads the wake queue for a message that is there already."""
NOT_COMPARED = ("timestamp",)
"""The fields of a wake message hash that differ between two adds of one message. ``timestamp``
is the time of the add in ms."""

Ts = Callable[..., Any]


class Render(BaseModel):
    text: str


def run_ts(command: str, db_url: str, *args: str) -> Any:
    """Runs one command of the TS driver on the tables of this file and returns its JSON."""
    done = subprocess.run(
        ["node", "--import", "tsx", str(SCRIPT), command, db_url, SUFFIX, *args],
        cwd=ROOT,
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
    )
    assert done.returncode == 0, done.stderr
    return json.loads(done.stdout.strip().splitlines()[-1])


@pytest.fixture(scope="module", autouse=True)
def tables(db_url: str) -> Iterator[None]:
    run_ts("tables", db_url)
    yield
    with psycopg.connect(db_url, autocommit=True) as conn:
        for name in TABLES:
            conn.execute(f'DROP TABLE IF EXISTS "lwq_x_{name}_{SUFFIX}"'.encode())


@pytest.fixture
def prefix() -> str:
    return f"lwx-{uuid.uuid4().hex[:8]}"


@pytest.fixture
def kind() -> str:
    return f"xlang.k{uuid.uuid4().hex[:10]}"


@pytest.fixture
async def redis() -> AsyncIterator[Redis]:
    client = Redis.from_url(redis_test_url(), decode_responses=True)
    yield client
    await client.aclose()


@pytest.fixture
async def wakes(redis: Redis, prefix: str) -> AsyncIterator[WakeQueue]:
    """The wake queue of lane ``default``. Its keys go after the test."""
    found = WakeQueue(redis, prefix)
    yield found
    await found.drop()


@pytest.fixture
async def driver(db_url: str, prefix: str) -> AsyncIterator[BullMqQueueDriver]:
    config = {
        "url": redis_test_url(),
        "dbUrl": db_url,
        "table": f"lwq_x_jobs_{SUFFIX}",
        "inboundTable": f"lwq_x_inbound_{SUFFIX}",
        "effectsTable": f"lwq_x_effects_{SUFFIX}",
        "pausesTable": f"lwq_x_pauses_{SUFFIX}",
        "prefix": prefix,
    }
    built = BullMqQueueDriver(config)
    yield built
    await built.aclose()


@pytest.fixture
def ts(db_url: str, prefix: str) -> Ts:
    """Runs one command of the TS driver on the key prefix of the test."""

    def run(command: str, *args: str) -> Any:
        return run_ts(command, db_url, redis_test_url(), prefix, *args)

    return run


async def state(driver: BullMqQueueDriver, job_id: str) -> object:
    row = await driver.state(job_id)
    assert row is not None
    return row["state"]


async def test_runs_a_ts_job_on_an_idle_python_worker_before_its_poll_time_ends(
    ts: Ts, driver: BullMqQueueDriver, wakes: WakeQueue, kind: str
) -> None:
    seen: list[tuple[str, Render, str | None, int]] = []
    stop = asyncio.Event()

    @job(kind, payload=Render)
    async def render(p: Render, ctx: JobContext) -> None:
        seen.append((ctx.id, p, ctx.tenant_id, ctx.attempts))
        stop.set()

    running = asyncio.create_task(
        Worker(driver, [render], concurrency=1, poll_ms=LONG_POLL_MS).run(stop)
    )
    # The first read of the wake queue runs a stalled check: the claim poll is over then, and
    # the worker is idle.
    while not await wakes.checked():
        await asyncio.sleep(0)
    job_input = {"kind": kind, "payload": {"text": "from TS"}, "tenantId": TENANT}
    written = await asyncio.to_thread(ts, "enqueue", json.dumps(job_input))
    await running
    assert seen == [(written["id"], Render(text="from TS"), TENANT, 1)]
    assert await state(driver, written["id"]) == "succeeded"


async def test_completes_a_python_job_on_the_ts_driver_through_its_wake_message(
    ts: Ts, driver: BullMqQueueDriver, wakes: WakeQueue, kind: str
) -> None:
    job_id = await driver.enqueue(kind, {"text": "from Python"}, tenant_id=TENANT)
    assert await wakes.waiting() == [f"{job_id}.0"]
    taken = ts("take", kind, TAKE_MS)
    assert taken is not None
    assert (taken["id"], taken["kind"], taken["payload"], taken["tenantId"], taken["attempts"]) == (
        job_id,
        kind,
        {"text": "from Python"},
        TENANT,
        1,
    )
    assert await state(driver, job_id) == "succeeded"
    assert (await wakes.waiting(), await wakes.active()) == ([], [])


async def test_adds_the_wake_message_hash_that_the_ts_driver_adds(
    ts: Ts, driver: BullMqQueueDriver, wakes: WakeQueue, redis: Redis, kind: str
) -> None:
    wake = {"kind": kind, "id": str(uuid.uuid4()), "generation": 3}
    message_id = f"{wake['id']}.3"
    key = f"{wakes.key}:{message_id}"

    ts("publish", json.dumps(wake))
    from_ts: dict[str, str] = await redis.hgetall(key)
    assert await wakes.waiting() == [message_id]
    # One BullMQ id adds one message, so the message of TS goes before Python adds its own.
    await wakes.drop()
    await driver.wake(Wake(kind=kind, id=str(wake["id"]), generation=3))
    from_py: dict[str, str] = await redis.hgetall(key)
    assert await wakes.waiting() == [message_id]

    for name in NOT_COMPARED:
        assert from_ts.pop(name).isdigit()
        assert from_py.pop(name).isdigit()
    # BullMQ reads `opts` and `data` as JSON, so the order of their keys carries no meaning.
    for name in ("data", "opts"):
        assert json.loads(from_py.pop(name)) == json.loads(from_ts[name])
    assert from_py == {k: v for k, v in from_ts.items() if k not in ("data", "opts")}
    assert sorted(from_ts) == ["data", "delay", "name", "opts", "priority"]
    assert (from_ts["name"], from_ts["delay"], from_ts["priority"]) == (kind, "0", "0")
    assert json.loads(from_ts["data"]) == {"id": wake["id"], "generation": 3, "kind": kind}
    assert json.loads(from_ts["opts"]) == {
        "jobId": message_id,
        "attempts": 1,
        "removeOnComplete": True,
        "removeOnFail": True,
    }


async def test_leaves_no_key_of_a_queue_per_kind_and_none_of_a_dead_letter_queue(
    ts: Ts, driver: BullMqQueueDriver, wakes: WakeQueue, redis: Redis, prefix: str, kind: str
) -> None:
    from_ts = ts("enqueue", json.dumps({"kind": kind, "payload": {}, "tenantId": None}))["id"]
    in_python = await driver.wait_job(None, [kind], "py-worker", 30_000, 0)
    assert in_python is not None
    await driver.complete(in_python.id, "py-worker")
    from_py = await driver.enqueue(kind, {}, tenant_id=None)
    in_ts = ts("take", kind, TAKE_MS)
    assert in_ts is not None
    dying = await driver.enqueue(kind, {}, tenant_id=None)
    [claimed] = await driver.claim([kind], "py-worker", 30_000, 1)
    await driver.fail(claimed.id, "Error: boom", None, "py-worker")

    assert (in_python.id, in_ts["id"], claimed.id) == (from_ts, from_py, dying)
    assert await state(driver, dying) == "dead"
    assert await wakes.queues() == {"wake-default"}
    keys: list[str] = await redis.keys("*")
    assert [k for k in keys if kind in k or "lw.dead_letter" in k] == []
