"""The ``bullmq`` driver on the Redis of lw test: the queue contract suites, and the BullMQ layout
that the TS driver reads. Each test uses its own key prefix, so tests share the database."""

import inspect
import json
import subprocess
import sys
import uuid
from collections.abc import AsyncIterator

import pytest
from launchwright.kernel.testing import ContractCase, redis_test_url
from launchwright.queue import BullMqQueueDriver, QueueDriver
from launchwright.queue.testing import QUEUE_CONTRACT, QUEUE_NOTIFY_CONTRACT, QUEUE_WAIT_CONTRACT
from redis.asyncio import Redis

CASES = [*QUEUE_CONTRACT.cases, *QUEUE_NOTIFY_CONTRACT.cases, *QUEUE_WAIT_CONTRACT.cases]
TENANT = "0190f0f0-0000-7000-8000-0000000000aa"


@pytest.fixture
def prefix() -> str:
    return f"lwtest-{uuid.uuid4().hex[:8]}"


@pytest.fixture
async def driver(prefix: str) -> AsyncIterator[BullMqQueueDriver]:
    # A stalled check every 250 ms, as in the TS test, so a lease loss shows within a claim loop.
    built = BullMqQueueDriver({"url": redis_test_url(), "prefix": prefix, "stalledIntervalMs": 250})
    yield built
    await built.close()


@pytest.fixture
async def redis() -> AsyncIterator[Redis]:
    client = Redis.from_url(redis_test_url(), decode_responses=True)
    yield client
    await client.aclose()


def test_has_the_spec_version_of_the_queue_contract() -> None:
    assert BullMqQueueDriver({"url": redis_test_url()}).spec_version == QUEUE_CONTRACT.spec_version


@pytest.mark.parametrize("case", CASES, ids=[case.name for case in CASES])
async def test_passes_each_case_of_the_queue_contracts(
    case: ContractCase[QueueDriver], driver: BullMqQueueDriver
) -> None:
    outcome = case.run(driver)
    if inspect.isawaitable(outcome):
        await outcome


async def test_writes_the_job_hash_that_the_ts_driver_reads(
    driver: BullMqQueueDriver, redis: Redis, prefix: str
) -> None:
    job_id = await driver.enqueue(
        "media.transcribe", {"url": "a"}, tenant_id=TENANT, priority=3, dedupe_key="clip-1"
    )
    raw = await redis.hgetall(f"{prefix}:media.transcribe:{job_id}")
    data, opts = json.loads(raw["data"]), json.loads(raw["opts"])
    assert raw["name"] == "media.transcribe"
    assert set(data) == {
        "payload",
        "tenantId",
        "runAt",
        "priority",
        "attempts",
        "maxAttempts",
        "lastError",
        "dedupeKey",
        "trace",
    }
    assert (data["payload"], data["tenantId"], data["priority"], data["attempts"]) == (
        {"url": "a"},
        TENANT,
        3,
        0,
    )
    assert (data["maxAttempts"], data["lastError"], data["dedupeKey"]) == (5, None, "clip-1")
    assert data["runAt"].endswith("Z")
    assert (opts["attempts"], opts["removeOnComplete"], opts["removeOnFail"]) == (1, True, True)
    assert opts["de"] == {"id": "media.transcribe:clip-1"}
    assert raw["priority"] == str(32768 - 3)


async def test_returns_the_live_job_for_a_second_enqueue_with_its_caller_id(
    driver: BullMqQueueDriver,
) -> None:
    given = str(uuid.uuid4())
    first = await driver.enqueue("media.transcribe", {"n": 1}, tenant_id=None, id=given)
    second = await driver.enqueue("media.transcribe", {"n": 2}, tenant_id=None, id=given)
    assert (first, second) == (given, given)


async def test_gives_the_attempt_back_on_release(driver: BullMqQueueDriver) -> None:
    job_id = await driver.enqueue("media.transcribe", {}, tenant_id=None)
    [job] = await driver.claim(["media.transcribe"], "w1", 5_000, 1)
    await driver.release(job.id, "w1")
    [again] = await driver.claim(["media.transcribe"], "w2", 5_000, 1)
    assert (again.id, again.attempts) == (job_id, 1)
    assert await driver.heartbeat(job_id, 5_000, "w2") is False


async def test_moves_a_job_past_its_last_attempt_to_dead_at_claim(
    driver: BullMqQueueDriver, redis: Redis, prefix: str
) -> None:
    # A TS claim that lost its lease on the last attempt leaves attempts equal to maxAttempts.
    job_id = await driver.enqueue("media.transcribe", {}, tenant_id=None, max_attempts=1)
    key = f"{prefix}:media.transcribe:{job_id}"
    data = json.loads(await redis.hget(key, "data") or "{}")
    await redis.hset(key, "data", json.dumps({**data, "attempts": 1}))
    assert await driver.claim(["media.transcribe"], "w1", 5_000, 1) == []
    [dead] = [d for d in await driver.dead_letters(1000) if d.id == job_id]
    assert (dead.kind, dead.attempts, dead.last_error) == ("media.transcribe", 1, "lease expired")


def test_imports_no_bullmq_in_a_process_on_another_driver() -> None:
    script = (
        "import sys\n"
        "from launchwright.queue import QueueManager\n"
        "QueueManager({'default': 'fake'}).driver()\n"
        "QueueManager({'default': 'bullmq', 'drivers': {'bullmq': {'url': 'redis://h'}}}).driver()\n"
        "print('bullmq' in sys.modules)\n"
    )
    found = subprocess.run(
        [sys.executable, "-c", script], capture_output=True, text=True, check=True
    )
    assert found.stdout.strip() == "False"
