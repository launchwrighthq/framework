"""The rabbitmq driver: the queue contract on Postgres rows, the lane queues on a stub broker, and
the real ``PikaWake`` on the RabbitMQ of lw test services."""

import asyncio
import json
import uuid
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta

import pika  # type: ignore[import-untyped]
import psycopg
import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.kernel.testing import contract_tests
from launchwright.queue import JobContext, RabbitMqQueueDriver, Worker, job
from launchwright.queue.drivers.queue.rabbitmq import lane_arguments
from launchwright.queue.testing import (
    QUEUE_AFFINITY_CONTRACT,
    QUEUE_CONTRACT,
    QUEUE_NOTIFY_CONTRACT,
    QUEUE_WAIT_CONTRACT,
    effects_table_sql,
    inbound_table_sql,
    jobs_table_sql,
)

from ....support.rabbit_vhost import RabbitVhost
from ....support.wake_stub import WakeStub

URL = ""
TABLE = f"lwq_rmq_{uuid.uuid4().hex[:10]}"
INBOUND = f"{TABLE}_inbound"
EFFECTS = f"{TABLE}_effects"
LANES = {"task": ["tenant.*"], "task-api": ["tenant.api.*"]}
DELIVERY_LIMIT = 5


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


def declare_queues(vhost: RabbitVhost) -> None:
    """Declare the quorum queues of the real-broker tests before a driver sends a wake to them.

    A driver that opens its wake channel while the broker cannot form a new quorum queue loses
    the wake by design (the claim poll finds the job), and ``wait_job`` alone has no claim poll.
    """
    vhost.declare(
        {"lwt.dead": {"x-queue-type": "quorum"}, "lwt.task": lane_arguments("lwt", DELIVERY_LIMIT)}
    )


@pytest.fixture
def vhost() -> Iterator[RabbitVhost]:
    found = RabbitVhost()
    found.create()
    declare_queues(found)
    yield found
    found.delete()


@pytest.fixture
def drivers() -> Iterator[list[RabbitMqQueueDriver]]:
    opened: list[RabbitMqQueueDriver] = []
    yield opened
    for d in opened:
        d.close()


def config(amqp_url: str, db_url: str | None = None) -> dict[str, object]:
    return {
        "url": amqp_url,
        "dbUrl": db_url or URL,
        "table": TABLE,
        "inboundTable": INBOUND,
        "effectsTable": EFFECTS,
        "project": "lwt",
        "lanes": LANES,
        "deliveryLimit": DELIVERY_LIMIT,
    }


def driver(stub: WakeStub, db_url: str | None = None) -> RabbitMqQueueDriver:
    return RabbitMqQueueDriver(config("amqp://stub", db_url), wake=stub.channel)


def real(vhost: RabbitVhost, opened: list[RabbitMqQueueDriver]) -> RabbitMqQueueDriver:
    d = RabbitMqQueueDriver(config(vhost.url))
    opened.append(d)
    return d


def kinds() -> tuple[str, str, str]:
    tag = uuid.uuid4().hex[:8]
    return f"tenant.k{tag}", f"tenant.api.k{tag}", f"mail.k{tag}"


def first_message(url: str, queue: str) -> bytes | None:
    """The first message of ``queue`` within 10 s, or None."""
    with pika.BlockingConnection(pika.URLParameters(url)) as conn:
        channel = conn.channel()
        for method, _, body in channel.consume(queue, auto_ack=True, inactivity_timeout=10):
            return None if method is None else bytes(body)
    return None


test_rabbitmq_contract = contract_tests(QUEUE_CONTRACT, lambda: driver(WakeStub()))
test_rabbitmq_wait_contract = contract_tests(QUEUE_WAIT_CONTRACT, lambda: driver(WakeStub()))
test_rabbitmq_affinity_contract = contract_tests(
    QUEUE_AFFINITY_CONTRACT, lambda: driver(WakeStub())
)
test_rabbitmq_notify_contract = contract_tests(QUEUE_NOTIFY_CONTRACT, lambda: driver(WakeStub()))


async def test_sends_the_wake_of_each_due_job_to_the_queue_of_its_lane() -> None:
    stub = WakeStub()
    d = driver(stub)
    task, api, other = kinds()
    ids = [await d.enqueue(kind, {}, tenant_id=None) for kind in (task, api, other)]
    later = datetime.now(UTC) + timedelta(hours=1)
    await d.enqueue(task, {}, tenant_id=None, run_at=later)
    queues = ("lwt.task", "lwt.task-api", "lwt.default")
    sent = {q: [json.loads(b) for b in stub.sent(q)] for q in queues}
    assert sent == {
        "lwt.task": [{"id": ids[0], "generation": 0}],
        "lwt.task-api": [{"id": ids[1], "generation": 0}],
        "lwt.default": [{"id": ids[2], "generation": 0}],
    }


async def test_sends_no_wake_for_a_poll_only_kind_and_claims_it_by_poll() -> None:
    stub = WakeStub()
    d = RabbitMqQueueDriver({**config("amqp://stub"), "pollOnly": ["gpu.*"]}, wake=stub.channel)
    tag = uuid.uuid4().hex[:8]
    gpu, other = f"gpu.chat{tag}", f"mail.k{tag}"
    gpu_id = await d.enqueue(gpu, {}, tenant_id=None)
    other_id = await d.enqueue(other, {}, tenant_id=None)
    [claimed] = await d.claim([gpu], "w1", 5_000, 1)
    await d.fail(claimed.id, "Error: x", datetime.now(UTC) - timedelta(seconds=1), "w1")
    sent = {q: [json.loads(b) for b in stub.sent(q)] for q in stub.queues}
    assert sent == {"lwt.default": [{"id": other_id, "generation": 0}]}
    [again] = await d.claim([gpu], "w2", 5_000, 1)
    assert (claimed.id, again.id) == (gpu_id, gpu_id)


def test_refuses_a_poll_only_pattern_with_a_payload_rule() -> None:
    with pytest.raises(LaunchwrightError) as caught:
        RabbitMqQueueDriver(
            {**config("amqp://stub"), "pollOnly": ["gpu.*[binding=api]"]},
            wake=WakeStub().channel,
        )
    assert caught.value.code == "queue.lane.pattern"
    assert caught.value.context["pattern"] == "gpu.*[binding=api]"


async def test_claims_only_the_jobs_of_the_lanes_of_the_worker() -> None:
    stub = WakeStub()
    d = driver(stub)
    task, api, _ = kinds()
    task_id = await d.enqueue(task, {}, tenant_id=None)
    await d.enqueue(api, {}, tenant_id=None)
    job = await d.wait_job(["task"], [task, api], "w1", 5_000, 1)
    assert job is not None
    assert job.id == task_id
    assert (stub.sent("lwt.task"), len(stub.sent("lwt.task-api"))) == ([], 1)
    assert [t.outcome for t in stub.taken] == ["ack"]


async def test_sends_a_poison_message_to_the_dead_letter_queue() -> None:
    stub = WakeStub()
    d = driver(stub)
    stub.channel().publish("lwt.task", b"not json")
    assert await d.wait_job(["task"], [], "w1", 5_000, 1) is None
    assert (stub.dead, [t.outcome for t in stub.taken]) == ([b"not json"], ["reject"])


async def test_drops_a_wake_whose_generation_is_older_than_the_row() -> None:
    stub = WakeStub()
    d = driver(stub)
    task, _, _ = kinds()
    job_id = await d.enqueue(task, {}, tenant_id=None)
    [claimed] = await d.claim([task], "w1", 5_000, 1)
    await d.fail(claimed.id, "Error: x", datetime.now(UTC) - timedelta(seconds=1), "w1")
    assert await d.wait_job(["task"], [task], "w2", 5_000, 1) is None
    row = await d.state(job_id)
    assert row is not None
    assert (row["state"], row["generation"], stub.taken[0].outcome) == ("failed", 1, "ack")


async def test_leaves_the_message_unacknowledged_when_the_claim_fails() -> None:
    stub = WakeStub()
    broken = driver(stub, db_url="postgresql://nobody@127.0.0.1:1/none")
    body = json.dumps({"id": str(uuid.uuid4()), "generation": 0}).encode()
    stub.channel().publish("lwt.task", body)
    with pytest.raises(LaunchwrightError) as caught:
        await broken.wait_job(["task"], ["tenant.sync"], "w1", 5_000, 1)
    assert caught.value.code == "queue.postgres.connect"
    assert ([t.outcome for t in stub.taken], stub.sent("lwt.task")) == (["release"], [body])


async def test_wakes_the_lane_when_an_event_resumes_a_job() -> None:
    stub = WakeStub()
    d = driver(stub)
    task, _, _ = kinds()
    await d.enqueue(task, {}, tenant_id=None)
    [job] = await d.claim([task], "w1", 5_000, 1)
    await d.suspend(job.id, f"render:{job.id}")
    stub.queues.clear()
    assert await d.resume(f"render:{job.id}") == 1
    assert [json.loads(b) for b in stub.sent("lwt.task")] == [{"id": job.id, "generation": 1}]


async def test_keeps_the_saved_job_when_the_wake_channel_does_not_open() -> None:
    stub = WakeStub(fail_open=True)
    d = driver(stub)
    kind = f"py.down{uuid.uuid4().hex[:8]}"
    job_id = await d.enqueue(kind, {}, tenant_id=None)
    [job] = await d.claim([kind], "w1", 5_000, 1)
    assert job.id == job_id
    stub.fail_open = False
    await d.enqueue(kind, {}, tenant_id=None)
    assert stub.opened == 1


async def test_keeps_the_saved_job_when_the_wake_publish_fails() -> None:
    stub = WakeStub(fail_publish=True)
    d = driver(stub)
    kind = f"py.lost{uuid.uuid4().hex[:8]}"
    job_id = await d.enqueue(kind, {}, tenant_id=None)
    [job] = await d.claim([kind], "w1", 5_000, 1)
    assert job.id == job_id
    stub.fail_publish = False
    await d.enqueue(kind, {}, tenant_id=None)
    assert stub.opened == 2


async def test_runs_a_job_whose_wake_channel_did_not_open_through_the_claim_poll() -> None:
    stub = WakeStub(fail_open=True)
    d = driver(stub)
    task, _, _ = kinds()
    ran: list[str] = []
    stop = asyncio.Event()

    @job(task)
    async def handle(_payload: dict[str, object], ctx: JobContext) -> None:
        ran.append(ctx.id)
        stop.set()

    job_id = await d.enqueue(task, {}, tenant_id=None)
    await Worker(d, [handle], concurrency=1, lanes=["task"]).run(stop)
    assert (ran, stub.opened, stub.sent("lwt.task")) == ([job_id], 0, [])


async def test_claims_a_job_through_the_real_broker(
    vhost: RabbitVhost, drivers: list[RabbitMqQueueDriver]
) -> None:
    producer, worker = real(vhost, drivers), real(vhost, drivers)
    task, _, _ = kinds()
    assert await worker.wait_job(["task"], [task], "w1", 5_000, 0) is None
    job_id = await producer.enqueue(task, {}, tenant_id=None)
    job = await worker.wait_job(["task"], [task], "w1", 5_000, 10)
    assert job is not None
    assert job.id == job_id


async def test_routes_a_poison_message_to_the_real_dead_letter_queue(
    vhost: RabbitVhost, drivers: list[RabbitMqQueueDriver]
) -> None:
    worker = real(vhost, drivers)
    task, _, _ = kinds()
    assert await worker.wait_job(["task"], [task], "w1", 5_000, 0) is None
    with pika.BlockingConnection(pika.URLParameters(vhost.url)) as conn:
        conn.channel().basic_publish("", "lwt.task", b"{broken")
    assert await worker.wait_job(["task"], [task], "w1", 5_000, 10) is None
    assert first_message(vhost.url, "lwt.dead") == b"{broken"


async def test_claims_after_the_broker_closed_the_idle_connections(
    vhost: RabbitVhost, drivers: list[RabbitMqQueueDriver]
) -> None:
    producer, worker = real(vhost, drivers), real(vhost, drivers)
    task, _, _ = kinds()
    await producer.enqueue(task, {}, tenant_id=None)
    assert await worker.wait_job(["task"], [task], "w1", 5_000, 10) is not None
    vhost.reset()
    declare_queues(vhost)
    job_id = await producer.enqueue(task, {}, tenant_id=None)
    job = await worker.wait_job(["task"], [task], "w1", 5_000, 10)
    assert job is not None
    assert job.id == job_id
