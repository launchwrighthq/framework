"""The Python worker on the fake driver: retry with backoff, dead after max_attempts."""

import asyncio
from collections.abc import AsyncIterator
from datetime import timedelta
from typing import Any

import pytest
from dishka import AsyncContainer, Scope, provide
from launchwright.db import as_tenant, current_tenant
from launchwright.kernel import (
    BootError,
    Clock,
    LaunchwrightError,
    Provider,
    Settings,
    current_trace,
    make_container,
    start_trace,
    use_trace,
)
from launchwright.queue import (
    Backoff,
    ClaimedJob,
    FakeQueueDriver,
    JobContext,
    PermanentJobError,
    QueueManager,
    QueueProvider,
    RabbitMqQueueDriver,
    WaitFor,
    Worker,
    WorkerOptions,
    backoff_ms,
    job,
    queue_settings,
)
from launchwright.testing import FakeClock
from pydantic import BaseModel


class Echo(BaseModel):
    text: str
    n: int


def test_backoff_follows_the_contract_formula() -> None:
    b = Backoff(5_000, 3_600_000)
    assert backoff_ms(1, b, lambda: 0.0) == 2_500
    assert backoff_ms(1, b, lambda: 1.0) == 5_000
    assert backoff_ms(3, b, lambda: 1.0) == 20_000
    assert backoff_ms(20, b, lambda: 1.0) == 3_600_000


async def test_retries_with_backoff_then_dead_with_last_error(clock: FakeClock) -> None:
    driver = FakeQueueDriver(clock)
    calls = 0

    @job("py.flaky", payload=Echo, max_attempts=3, backoff=Backoff(40, 40))
    async def flaky(p: Echo, ctx: JobContext) -> None:
        nonlocal calls
        calls += 1
        raise RuntimeError(f"boom {calls}")

    manager = QueueManager({"default": "fake"}).extend("fake", lambda cfg: driver)
    worker = Worker(driver, [flaky], WorkerOptions(clock=clock))
    job_id = await manager.dispatch(flaky, {"text": "x", "n": 1})
    assert driver.jobs[job_id].job.max_attempts == 3

    assert await worker.run_once() == 1
    stored = driver.jobs[job_id]
    assert (stored.state, stored.job.attempts, stored.job.last_error) == (
        "failed",
        1,
        "RuntimeError: boom 1",
    )
    assert await worker.run_once() == 0
    for _ in range(2):
        await clock.advance(0.06)
        assert await worker.run_once() == 1
    stored = driver.jobs[job_id]
    assert (stored.state, stored.job.attempts, stored.job.last_error) == (
        "dead",
        3,
        "RuntimeError: boom 3",
    )
    assert calls == 3


async def test_bad_payload_and_permanent_error_go_to_dead_at_once() -> None:
    driver = FakeQueueDriver()

    @job("py.strict", payload=Echo)
    async def strict(p: Echo, ctx: JobContext) -> None:
        raise PermanentJobError("gone")

    bad = await driver.enqueue("py.strict", {"text": 1}, tenant_id=None)
    good = await driver.enqueue("py.strict", {"text": "a", "n": 1}, tenant_id=None)
    await Worker(driver, [strict]).run_once()
    assert driver.jobs[bad].state == "dead"
    assert (driver.jobs[bad].job.last_error or "").startswith("LaunchwrightError")
    assert driver.jobs[good].state == "dead"
    assert driver.jobs[good].job.last_error == "PermanentJobError: gone"


async def test_handler_gets_the_model_and_the_tenant() -> None:
    driver = FakeQueueDriver()
    seen: list[Any] = []

    @job("py.echo", payload=Echo)
    async def echo(p: Echo, ctx: JobContext) -> None:
        seen.append((p, ctx.tenant_id, ctx.attempts))

    tenant = "0190f0f0-0000-7000-8000-0000000000ee"
    job_id = await driver.enqueue("py.echo", {"text": "a", "n": 2}, tenant_id=tenant)
    await Worker(driver, [echo]).run_once()
    assert seen == [(Echo(text="a", n=2), tenant, 1)]
    assert driver.jobs[job_id].state == "succeeded"


async def test_run_loop_stops_and_drains() -> None:
    driver = FakeQueueDriver()
    done: list[int] = []
    all_done = asyncio.Event()

    @job("py.slow")
    async def slow(p: dict[str, Any], ctx: JobContext) -> None:
        await asyncio.sleep(0)
        done.append(p["n"])
        if len(done) == 5:
            all_done.set()

    worker = Worker(driver, [slow], WorkerOptions(concurrency=2, poll_ms=10))
    stop = asyncio.Event()
    loop = asyncio.create_task(worker.run(stop))
    for n in range(5):
        await driver.enqueue("py.slow", {"n": n}, tenant_id=None)
    await asyncio.wait_for(all_done.wait(), 10)
    stop.set()
    await loop
    assert sorted(done) == [0, 1, 2, 3, 4]


async def test_suspends_a_job_that_waits_and_runs_it_after_the_resume() -> None:
    driver = FakeQueueDriver()
    runs: list[int] = []

    @job("py.render")
    async def render(p: dict[str, Any], ctx: JobContext) -> None:
        runs.append(ctx.attempts)
        if len(runs) == 1:
            raise WaitFor("render:7")

    job_id = await driver.enqueue("py.render", {}, tenant_id=None)
    worker = Worker(driver, [render])
    await worker.run_once()
    assert (driver.jobs[job_id].state, driver.jobs[job_id].lease_owner) == ("waiting", "render:7")
    assert await worker.run_once() == 0
    assert await driver.resume("render:7") == 1
    await worker.run_once()
    assert driver.jobs[job_id].state == "succeeded"
    assert runs == [1, 1]


async def test_kills_a_waiting_job_on_a_driver_without_the_capability() -> None:
    driver = FakeQueueDriver()
    driver.capabilities = driver.capabilities - {"wait"}

    @job("py.render")
    async def render(p: dict[str, Any], ctx: JobContext) -> None:
        raise WaitFor("render:8")

    job_id = await driver.enqueue("py.render", {}, tenant_id=None)
    await Worker(driver, [render]).run_once()
    assert driver.jobs[job_id].state == "dead"
    assert "lacks the capability 'wait'" in (driver.jobs[job_id].job.last_error or "")


async def test_run_loop_runs_the_job_that_the_driver_wait_job_claims() -> None:
    driver = FakeQueueDriver()
    woke = asyncio.Event()
    done = asyncio.Event()

    async def wait_job(
        lanes: list[str] | None,
        kinds: list[str],
        owner: str,
        lease_ms: int,
        timeout_s: float,
        **filters: Any,
    ) -> ClaimedJob | None:
        await woke.wait()
        woke.clear()
        claimed = await driver.claim(kinds, owner, lease_ms, 1)
        return claimed[0] if claimed else None

    driver.wait_job = wait_job  # type: ignore[attr-defined]

    @job("py.quick")
    async def quick(p: dict[str, Any], ctx: JobContext) -> None:
        done.set()

    worker = Worker(driver, [quick], WorkerOptions(poll_ms=3_600_000))
    stop = asyncio.Event()
    loop = asyncio.create_task(worker.run(stop))
    await asyncio.sleep(0)
    await driver.enqueue("py.quick", {}, tenant_id=None)
    woke.set()
    await asyncio.wait_for(done.wait(), 10)
    stop.set()
    woke.set()
    await loop


async def test_waits_one_poll_interval_after_wait_job_fails() -> None:
    driver = FakeQueueDriver()
    calls: list[int] = []

    async def wait_job(
        lanes: list[str] | None,
        kinds: list[str],
        owner: str,
        lease_ms: int,
        timeout_s: float,
        **filters: Any,
    ) -> ClaimedJob | None:
        calls.append(len(calls))
        raise LaunchwrightError("queue.rabbitmq.connect", "the broker is down")

    driver.wait_job = wait_job  # type: ignore[attr-defined]

    @job("py.quick")
    async def quick(p: dict[str, Any], ctx: JobContext) -> None:
        return None

    worker = Worker(driver, [quick], poll_ms=3_600_000)
    stop = asyncio.Event()
    loop = asyncio.create_task(worker.run(stop))
    for _ in range(50):
        await asyncio.sleep(0)
    stop.set()
    await loop
    assert calls == [0]


async def test_takes_no_wake_message_while_it_has_no_job() -> None:
    driver = FakeQueueDriver()
    calls: list[list[str]] = []

    async def wait_job(
        lanes: list[str] | None,
        kinds: list[str],
        owner: str,
        lease_ms: int,
        timeout_s: float,
        **filters: Any,
    ) -> ClaimedJob | None:
        calls.append(kinds)
        return None

    driver.wait_job = wait_job  # type: ignore[attr-defined]
    worker = Worker(driver, [], poll_ms=1)
    stop = asyncio.Event()
    assert await worker._idle(stop) is None
    assert calls == []


async def test_kills_a_job_whose_result_is_not_json() -> None:
    driver = FakeQueueDriver()

    @job("py.odd")
    async def odd(p: dict[str, Any], ctx: JobContext) -> object:
        return object()

    job_id = await driver.enqueue("py.odd", {}, tenant_id=None)
    await Worker(driver, [odd]).run_once()
    stored = driver.jobs[job_id]
    assert stored.state == "dead"
    assert "is not a JSON value" in (stored.job.last_error or "")


def test_missing_url_fails_boot_and_names_the_key() -> None:
    with pytest.raises(BootError) as caught:
        make_container(
            [QueueProvider()], {"queue": {"default": "postgres"}}, env_file=".env.production"
        )
    assert caught.value.key == "queue.drivers.postgres.url"
    assert ".env.production" in str(caught.value)


class FixedClock(Provider):
    """Gives the container the clock of the test, in place of the system clock."""

    scope = Scope.APP

    def __init__(self, clock: Clock) -> None:
        super().__init__()
        self._clock = clock

    @provide
    def clock(self) -> Clock:
        return self._clock


@pytest.fixture
async def fake_app(clock: FakeClock) -> AsyncIterator[AsyncContainer]:
    container = make_container([QueueProvider(), FixedClock(clock)], {"queue": {"default": "fake"}})
    yield container
    await container.close()


async def test_the_config_fake_driver_judges_a_delay_by_the_app_clock(
    clock: FakeClock, fake_app: AsyncContainer
) -> None:
    manager = await fake_app.get(QueueManager)
    job_id = await manager.dispatch("py.delayed", {}, run_at=clock.now() + timedelta(minutes=10))
    driver = manager.driver()
    assert await driver.claim(["py.delayed"], "w", 1_000, 1) == []
    await clock.advance(599)
    assert await driver.claim(["py.delayed"], "w", 1_000, 1) == []
    await clock.advance(1)
    assert [c.id for c in await driver.claim(["py.delayed"], "w", 1_000, 1)] == [job_id]


async def test_the_workers_of_the_config_fake_driver_read_the_app_clock(
    clock: FakeClock, fake_app: AsyncContainer
) -> None:
    manager = await fake_app.get(QueueManager)
    assert manager.worker([]).clock is clock
    assert manager.sync_worker([]).clock is clock


def test_postgres_takes_db_url_and_the_table_map() -> None:
    settings = queue_settings(
        Settings({"db": {"url": "postgresql://u:p@h/d", "tables": {"queue": {"jobs": "tasks"}}}})
    )
    assert settings.drivers["postgres"] == {"url": "postgresql://u:p@h/d", "table": "tasks"}
    manager = QueueManager(settings)
    manager.check_drivers()


def test_rabbitmq_takes_the_job_rows_from_the_db_section() -> None:
    queue = {"default": "rabbitmq", "drivers": {"rabbitmq": {"url": "amqp://broker"}}}
    settings = Settings({"db": {"url": "postgresql://u:p@db/app"}, "queue": queue})
    built = QueueManager(queue_settings(settings)).driver()
    assert isinstance(built, RabbitMqQueueDriver)
    assert (built.rabbit.url, built.rabbit.db_url) == ("amqp://broker", "postgresql://u:p@db/app")


def test_a_job_that_needs_a_missing_capability_fails() -> None:
    @job("py.urgent", needs=("exactlyOnceWindow",))
    async def urgent(p: dict[str, Any], ctx: JobContext) -> None:
        return None

    with pytest.raises(BootError) as caught:
        QueueManager({"default": "fake"}).check_jobs([urgent])
    assert caught.value.code == "queue.capability"
    assert caught.value.key == "queue.default"


async def test_finishes_the_job_when_a_heartbeat_hits_a_database_error(clock: FakeClock) -> None:
    driver = FakeQueueDriver(clock)
    driver.heartbeat_error = OSError("the database is down")

    @job("py.beat")
    async def beat(p: dict[str, Any], ctx: JobContext) -> dict[str, bool]:
        await clock.advance(1)
        return {"lost": ctx.lease_lost.is_set()}

    job_id = await driver.enqueue("py.beat", {}, tenant_id=None)
    await Worker(driver, [beat], WorkerOptions(clock=clock, heartbeat_ms=1_000)).run_once()
    stored = driver.jobs[job_id]
    assert (stored.state, stored.result) == ("succeeded", {"lost": False})


async def test_moves_a_running_job_to_cancelled_after_a_cancel_request(clock: FakeClock) -> None:
    driver = FakeQueueDriver(clock)

    @job("py.long")
    async def long(p: dict[str, Any], ctx: JobContext) -> None:
        driver.jobs[ctx.id].cancel_requested = True
        await clock.advance(10)
        ctx.check()

    worker = Worker(driver, [long], WorkerOptions(clock=clock))
    job_id = await driver.enqueue("py.long", {}, tenant_id=None)
    assert await worker.run_once() == 1
    stored = driver.jobs[job_id]
    assert (stored.state, stored.job.attempts, stored.job.last_error) == ("cancelled", 1, None)


async def test_spends_no_attempt_when_the_effect_finds_the_lease_ended(clock: FakeClock) -> None:
    driver = FakeQueueDriver(clock)
    calls: list[str] = []

    @job("py.late")
    async def late(p: dict[str, Any], ctx: JobContext) -> None:
        clock.set("2026-01-01T00:00:31Z")
        await ctx.effect("report.push", "k1", calls.append)

    worker = Worker(driver, [late], WorkerOptions(clock=clock))
    job_id = await driver.enqueue("py.late", {}, tenant_id=None)
    assert await worker.run_once() == 1
    stored = driver.jobs[job_id]
    assert (calls, driver.effects.rows, stored.state, stored.job.attempts) == ([], {}, "running", 1)
    await driver.sweep()
    assert (stored.state, stored.job.attempts, stored.job.lease_losses) == ("queued", 0, 1)


async def test_claims_a_waiting_job_after_the_affinity_function_adds_its_value() -> None:
    driver = FakeQueueDriver()
    hosts: list[set[str]] = [{"h1"}]

    @job("py.host")
    async def host(p: dict[str, Any], ctx: JobContext) -> None:
        return None

    worker = Worker(driver, [host], WorkerOptions(affinity=lambda: hosts[0]))
    job_id = await driver.enqueue("py.host", {}, tenant_id=None, affinity="h2")
    before = await worker.run_once()
    hosts[0] = {"h2"}
    assert (before, await worker.run_once(), driver.jobs[job_id].state) == (0, 1, "succeeded")


async def test_logs_a_failed_affinity_function_and_skips_the_claim(
    caplog: pytest.LogCaptureFixture,
) -> None:
    driver = FakeQueueDriver()

    def broken() -> set[str]:
        raise RuntimeError("host cache empty")

    @job("py.host")
    async def host(p: dict[str, Any], ctx: JobContext) -> None:
        return None

    worker = Worker(driver, [host], WorkerOptions(affinity=broken))
    await driver.enqueue("py.host", {}, tenant_id=None)
    assert await worker.run_once() == 0
    assert "queue.worker.hook_failed hook=affinity" in caplog.text


def test_manager_gives_the_affinity_set_to_both_workers() -> None:
    manager = QueueManager({"default": "fake"})

    @job("py.host")
    async def host(p: dict[str, Any], ctx: JobContext) -> None:
        return None

    @job("py.sync_host")
    def sync_host(p: dict[str, Any], ctx: Any) -> None:
        return None

    with pytest.raises(LaunchwrightError) as caught:
        manager.worker([host], affinity=["h1", ""])
    sync = manager.sync_worker([sync_host], affinity=["h2", "h1"])
    sync.close()
    assert (caught.value.code, sync.affinity) == ("queue.worker.affinity", ["h2", "h1"])


def test_takes_a_keyword_field_over_the_field_of_the_options() -> None:
    @job("py.keyword")
    async def keyword(p: dict[str, Any], ctx: JobContext) -> None:
        return None

    options = WorkerOptions(concurrency=2, poll_ms=10)
    worker = Worker(FakeQueueDriver(), [keyword], options, poll_ms=20)
    assert (worker.concurrency, worker.poll_ms) == (2, 20)


def test_refuses_a_keyword_that_names_no_option_field() -> None:
    with pytest.raises(TypeError):
        Worker(FakeQueueDriver(), [], WorkerOptions(), concurrence=2)


async def test_runs_a_job_inside_the_trace_of_its_producer(clock: FakeClock) -> None:
    driver = FakeQueueDriver(clock)
    seen: list[tuple[str, str | None]] = []
    producer = start_trace("00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01", "req-9")

    @job("py.traced", payload=Echo)
    async def traced(p: Echo, ctx: JobContext) -> None:
        found = current_trace()
        assert found is not None
        seen.append((found.trace_id, found.request_id))

    with use_trace(producer):
        await driver.enqueue("py.traced", {"text": "x", "n": 1}, tenant_id=None)
    assert await Worker(driver, [traced], WorkerOptions(clock=clock)).run_once() == 1
    assert seen == [(producer.trace_id, "req-9")]


async def test_runs_each_handler_in_the_tenant_of_its_job(clock: FakeClock) -> None:
    driver = FakeQueueDriver(clock)
    manager = QueueManager({"default": "fake"}).extend("fake", lambda cfg: driver)
    tenants = [f"0190f0f0-0000-7000-8000-{i:012x}" for i in range(3)]
    all_run = asyncio.Barrier(4)
    seen: dict[int, str | None] = {}

    @job("py.parent")
    async def parent(p: dict[str, Any], ctx: JobContext) -> None:
        await all_run.wait()
        seen[p["n"]] = current_tenant()
        await manager.dispatch("py.child", p)

    for n, tenant_id in enumerate([*tenants, None]):
        await manager.dispatch(parent, {"n": n}, tenant_id=tenant_id)
    # The tenant of the code that runs the worker never reaches a job, a system job included.
    with as_tenant("0190f0f0-0000-7000-8000-0000000000ff"):
        assert await Worker(driver, [parent], WorkerOptions(clock=clock)).run_once() == 4
    children = {
        f.job.payload["n"]: f.job.tenant_id
        for f in driver.jobs.values()
        if f.job.kind == "py.child"
    }
    assert seen == children == dict(enumerate([*tenants, None]))


async def test_records_a_job_whose_tenant_is_not_a_uuid_as_failed(clock: FakeClock) -> None:
    driver = FakeQueueDriver(clock)

    @job("py.never")
    async def never(p: dict[str, Any], ctx: JobContext) -> None:
        raise AssertionError("the handler ran")

    job_id = await driver.enqueue("py.never", {}, tenant_id="acme")
    await Worker(driver, [never], WorkerOptions(clock=clock)).run_once()
    found = driver.jobs[job_id].job.last_error
    assert found == 'LaunchwrightError: Tenant id "acme" is not a UUID.'
