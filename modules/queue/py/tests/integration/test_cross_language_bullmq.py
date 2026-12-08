"""One BullMQ queue on the Redis of lw test, shared by the TS and the Python ``bullmq`` drivers.
The TS half runs in ``ts-bullmq.mts``. Each test uses its own key prefix."""

import json
import re
import subprocess
import uuid
from collections.abc import AsyncIterator, Callable
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

import pytest
from launchwright.kernel.testing import redis_test_url
from launchwright.queue import BullMqQueueDriver, JobContext, QueueManager, job
from pydantic import BaseModel
from redis.asyncio import Redis

ROOT = Path(__file__).parents[5]
SCRIPT = ROOT / "modules" / "queue" / "ts" / "tests" / "support" / "ts-bullmq.mts"
TENANT = "0190f0f0-0000-7000-8000-0000000000ee"
KIND = "xlang.render"

Ts = Callable[..., Any]


class Render(BaseModel):
    text: str


@pytest.fixture
async def prefix() -> AsyncIterator[str]:
    name = f"lwx-{uuid.uuid4().hex[:8]}"
    yield name
    client = Redis.from_url(redis_test_url(), decode_responses=True)
    keys = [key async for key in client.scan_iter(f"{name}:*")]
    if keys:
        await client.delete(*keys)
    await client.aclose()


@pytest.fixture
async def driver(prefix: str) -> AsyncIterator[BullMqQueueDriver]:
    built = BullMqQueueDriver({"url": redis_test_url(), "prefix": prefix})
    yield built
    await built.close()


@pytest.fixture
async def redis() -> AsyncIterator[Redis]:
    client = Redis.from_url(redis_test_url(), decode_responses=True)
    yield client
    await client.aclose()


@pytest.fixture
async def manager(prefix: str) -> AsyncIterator[QueueManager]:
    drivers = {"bullmq": {"url": redis_test_url(), "prefix": prefix}}
    built = QueueManager({"default": "bullmq", "drivers": drivers})
    yield built
    await built.driver().close()


@pytest.fixture
def ts(prefix: str) -> Ts:
    """Runs one command of the TS driver on the prefix of the test and returns its JSON."""

    def run(command: str, *args: str) -> Any:
        done = subprocess.run(
            ["node", "--import", "tsx", str(SCRIPT), command, redis_test_url(), prefix, *args],
            cwd=ROOT,
            capture_output=True,
            text=True,
            timeout=120,
            check=False,
        )
        assert done.returncode == 0, done.stderr
        return json.loads(done.stdout.strip().splitlines()[-1])

    return run


def ts_enqueue(ts: Ts, **job_input: Any) -> dict[str, str]:
    found: dict[str, str] = ts("enqueue", json.dumps({"kind": KIND, **job_input}))
    return found


def layout(raw: dict[str, str], dedupe_key: str, job_id: str) -> dict[str, Any]:
    """The parts of a job hash that both languages must write alike. The job id and the dedupe key
    differ per job, so they become placeholders."""
    data, opts = json.loads(raw["data"]), json.loads(raw["opts"])
    text = json.dumps({"opts": opts, "deid": raw.get("deid")})
    opts_deid = json.loads(text.replace(job_id, "<id>").replace(f":{dedupe_key}", ":<key>"))
    return {
        "fields": sorted(raw),
        "name": raw["name"],
        "priority": raw["priority"],
        "delay": raw["delay"],
        "dataKeys": sorted(data),
        "data": {k: v for k, v in data.items() if k not in ("runAt", "dedupeKey")},
        "runAtForm": re.sub(r"\d", "0", data["runAt"]),
        "dedupeKey": data["dedupeKey"].replace(dedupe_key, "<key>"),
        **opts_deid,
    }


async def test_runs_a_ts_job_on_a_python_worker(
    ts: Ts, manager: QueueManager, prefix: str, redis: Redis
) -> None:
    written = ts_enqueue(ts, payload={"text": "from TS"}, tenantId=TENANT, maxAttempts=3)
    seen: list[tuple[Render, str | None, int, int]] = []

    @job(KIND, payload=Render, max_attempts=3)
    async def render(p: Render, ctx: JobContext) -> None:
        seen.append((p, ctx.tenant_id, ctx.attempts, ctx.max_attempts))

    assert await manager.worker([render], owner="py-worker").run_once() == 1
    assert seen == [(Render(text="from TS"), TENANT, 1, 3)]
    assert await redis.exists(f"{prefix}:{KIND}:{written['id']}") == 0


async def test_completes_a_python_job_on_the_ts_driver(
    ts: Ts, driver: BullMqQueueDriver, prefix: str, redis: Redis
) -> None:
    job_id = await driver.enqueue(KIND, {"text": "from Python"}, tenant_id=TENANT, priority=4)
    claimed = ts("complete", KIND)
    assert (claimed["id"], claimed["payload"], claimed["tenantId"]) == (
        job_id,
        {"text": "from Python"},
        TENANT,
    )
    assert (claimed["priority"], claimed["attempts"], claimed["maxAttempts"]) == (4, 1, 5)
    assert await redis.exists(f"{prefix}:{KIND}:{job_id}") == 0


async def test_gives_a_python_retry_to_a_ts_claim(ts: Ts, driver: BullMqQueueDriver) -> None:
    job_id = await driver.enqueue(KIND, {"text": "retry"}, tenant_id=None, max_attempts=3)
    [first] = await driver.claim([KIND], "py-worker", 30_000, 1)
    retry_at = driver.clock.now() + timedelta(milliseconds=300)
    await driver.fail(first.id, "Error: py boom", retry_at, "py-worker")
    await driver.clock.sleep(0.5)
    again = ts("claim", KIND)
    assert (again["id"], again["attempts"], again["lastError"]) == (job_id, 2, "Error: py boom")


async def test_lists_a_job_that_died_in_ts_in_python_dead_letters(
    ts: Ts, driver: BullMqQueueDriver
) -> None:
    job_id = await driver.enqueue(KIND, {"text": "dies in TS"}, tenant_id=TENANT)
    ts("fail", KIND, "Error: ts boom")
    dead = [d for d in await driver.dead_letters(100) if d.id == job_id]
    assert [(d.kind, d.tenant_id, d.attempts, d.last_error) for d in dead] == [
        (KIND, TENANT, 1, "Error: ts boom")
    ]


async def test_lists_a_job_that_died_in_python_in_ts_dead_letters(
    ts: Ts, driver: BullMqQueueDriver
) -> None:
    written = ts_enqueue(ts, payload={"text": "dies in Python"}, tenantId=TENANT)
    [claimed] = await driver.claim([KIND], "py-worker", 30_000, 1)
    await driver.fail(claimed.id, "Error: py boom", None, "py-worker")
    dead = [d for d in ts("dead") if d["id"] == written["id"]]
    assert [(d["kind"], d["tenantId"], d["attempts"], d["lastError"]) for d in dead] == [
        (KIND, TENANT, 1, "Error: py boom")
    ]


async def test_returns_one_id_for_one_dedupe_key_in_both_languages(
    ts: Ts, driver: BullMqQueueDriver
) -> None:
    from_ts = ts_enqueue(ts, payload={}, tenantId=None, dedupeKey="first")["id"]
    assert await driver.enqueue(KIND, {}, tenant_id=None, dedupe_key="first") == from_ts
    from_py = await driver.enqueue(KIND, {}, tenant_id=None, dedupe_key="second")
    assert ts_enqueue(ts, payload={}, tenantId=None, dedupeKey="second")["id"] == from_py


async def test_claims_the_ts_job_of_higher_priority_first(
    ts: Ts, driver: BullMqQueueDriver
) -> None:
    low = ts_enqueue(ts, payload={"text": "low"}, tenantId=None, priority=1)["id"]
    high = ts_enqueue(ts, payload={"text": "high"}, tenantId=None, priority=5)["id"]
    claimed = await driver.claim([KIND], "py-worker", 30_000, 2)
    assert [(c.id, c.priority) for c in claimed] == [(high, 5), (low, 1)]


async def test_claims_a_delayed_ts_job_only_after_its_run_time(
    ts: Ts, driver: BullMqQueueDriver
) -> None:
    # 2 s covers the exit of the node process between the enqueue and the first claim.
    written = ts_enqueue(ts, payload={"text": "later"}, tenantId=None, delayMs=2_000)
    run_at = datetime.fromisoformat(written["runAt"])
    assert await driver.claim([KIND], "py-worker", 30_000, 1) == []
    assert driver.clock.now() < run_at
    await driver.clock.sleep((run_at - driver.clock.now()).total_seconds() + 0.3)
    [claimed] = await driver.claim([KIND], "py-worker", 30_000, 1)
    assert (claimed.id, claimed.run_at) == (written["id"], run_at)


async def test_writes_the_job_hash_of_the_ts_driver(
    ts: Ts, driver: BullMqQueueDriver, prefix: str, redis: Redis
) -> None:
    payload = {"text": "parity", "n": 1}
    written = ts_enqueue(ts, payload=payload, tenantId=TENANT, priority=3, dedupeKey="dedupe-ts")
    ts_id = written["id"]
    py_id = await driver.enqueue(
        KIND, payload, tenant_id=TENANT, priority=3, dedupe_key="dedupe-py"
    )
    from_ts = await redis.hgetall(f"{prefix}:{KIND}:{ts_id}")
    from_py = await redis.hgetall(f"{prefix}:{KIND}:{py_id}")
    assert layout(from_py, "dedupe-py", py_id) == layout(from_ts, "dedupe-ts", ts_id)
    opts = json.loads(from_ts["opts"])
    assert (opts["attempts"], opts["removeOnComplete"], opts["removeOnFail"]) == (1, True, True)
    assert (opts["de"], from_ts["priority"]) == ({"id": f"{KIND}:dedupe-ts"}, str(32768 - 3))
