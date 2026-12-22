"""The ``SyncWorker`` on the fake driver: def handlers, effects, heartbeat, cancel and drain."""

from __future__ import annotations

import os
import signal
import threading
from collections.abc import Callable, Iterator
from typing import Any

import pytest
from launchwright.db import as_tenant, current_tenant
from launchwright.kernel import LaunchwrightError
from launchwright.queue import (
    ClaimedJob,
    FakeQueueDriver,
    JobDef,
    SyncJobContext,
    SyncWorker,
    SyncWorkerOptions,
    job,
    settled_event,
)
from launchwright.testing import FakeClock

type Build = Callable[..., SyncWorker]


@pytest.fixture
def build(clock: FakeClock) -> Iterator[Build]:
    made: list[SyncWorker] = []

    def make(driver: FakeQueueDriver, jobs: list[JobDef], **options: Any) -> SyncWorker:
        timings: dict[str, Any] = {"heartbeat_ms": 5, "poll_ms": 10, **options}
        worker = SyncWorker(driver, jobs, SyncWorkerOptions(clock=clock, **timings))
        made.append(worker)
        return worker

    yield make
    for worker in made:
        worker.close()


def enqueue(worker: SyncWorker, kind: str, payload: dict[str, Any]) -> str:
    return worker.runner.run(worker.driver.enqueue(kind, payload, tenant_id=None))


def test_runs_a_def_handler_and_saves_its_result(clock: FakeClock, build: Build) -> None:
    driver = FakeQueueDriver(clock)

    @job("sync.add")
    def add(p: dict[str, int], ctx: SyncJobContext) -> dict[str, int]:
        return {"sum": p["a"] + p["b"]}

    worker = build(driver, [add])
    job_id = enqueue(worker, "sync.add", {"a": 2, "b": 3})
    assert worker.run_once() == 1
    assert (driver.jobs[job_id].state, driver.jobs[job_id].result) == ("succeeded", {"sum": 5})


def test_refuses_an_async_handler(clock: FakeClock, build: Build) -> None:
    @job("sync.wrong")
    async def wrong(p: dict[str, Any], ctx: Any) -> None:
        return None

    with pytest.raises(LaunchwrightError) as caught:
        build(FakeQueueDriver(clock), [wrong])
    assert caught.value.code == "queue.job.handler"


def test_runs_a_confirmed_effect_once_on_the_sync_worker(clock: FakeClock, build: Build) -> None:
    driver = FakeQueueDriver(clock)
    keys: list[str] = []

    def call(key: str) -> dict[str, str]:
        keys.append(key)
        return {"id": key}

    @job("sync.report")
    def send(p: dict[str, Any], ctx: SyncJobContext) -> Any:
        found = ctx.effect("report.push", "k1", call)
        if ctx.attempts == 1:
            raise RuntimeError("crash after the send")
        return found

    worker = build(driver, [send])
    job_id = enqueue(worker, "sync.report", {})
    worker.run_once()
    clock.set("2026-01-01T02:00:00Z")
    worker.run_once()
    [effect] = driver.effects.rows.values()
    assert (effect.state, effect.calls, keys) == ("confirmed", 1, ["k1"])
    assert driver.jobs[job_id].result == {"id": "k1"}


def test_waits_for_an_unclear_effect_on_the_sync_worker(clock: FakeClock, build: Build) -> None:
    driver = FakeQueueDriver(clock)

    def timeout(key: str) -> None:
        raise TimeoutError("read timeout")

    @job("sync.unclear")
    def unclear(p: dict[str, Any], ctx: SyncJobContext) -> None:
        ctx.effect("report.push", "k2", timeout)

    worker = build(driver, [unclear])
    job_id = enqueue(worker, "sync.unclear", {})
    worker.run_once()
    [effect] = driver.effects.rows.values()
    stored = driver.jobs[job_id]
    assert (effect.state, stored.state, stored.lease_owner) == (
        "uncertain",
        "waiting",
        settled_event(effect.id),
    )


def test_cancels_the_job_after_a_cancel_request_seen_at_the_heartbeat(
    clock: FakeClock, build: Build
) -> None:
    driver = FakeQueueDriver(clock)
    seen: list[bool] = []

    @job("sync.long")
    def long(p: dict[str, Any], ctx: SyncJobContext) -> None:
        driver.jobs[ctx.id].cancel_requested = True
        seen.append(ctx.cancel.wait(30))
        ctx.check()

    worker = build(driver, [long])
    job_id = enqueue(worker, "sync.long", {})
    worker.run_once()
    stored = driver.jobs[job_id]
    assert (seen, stored.state, stored.job.attempts) == ([True], "cancelled", 1)
    assert (stored.lease_owner, stored.job.last_error) == (None, None)


def test_spends_no_attempt_when_the_lease_runs_out(clock: FakeClock, build: Build) -> None:
    driver = FakeQueueDriver(clock)
    driver.heartbeat_error = OSError("the database is down")

    @job("sync.cut")
    def cut(p: dict[str, Any], ctx: SyncJobContext) -> None:
        clock.set("2026-01-01T00:00:31Z")
        ctx.lease_lost.wait(30)
        ctx.check()

    worker = build(driver, [cut])
    job_id = enqueue(worker, "sync.cut", {})
    worker.run_once()
    stored = driver.jobs[job_id]
    assert (stored.state, stored.job.attempts) == ("running", 1)
    worker.runner.run(driver.sweep())
    assert (stored.state, stored.job.attempts, stored.job.lease_losses) == ("queued", 0, 1)


def test_sets_lease_lost_when_the_heartbeat_fails(clock: FakeClock, build: Build) -> None:
    driver = FakeQueueDriver(clock)
    codes: list[str] = []

    @job("sync.taken")
    def taken(p: dict[str, Any], ctx: SyncJobContext) -> None:
        driver.jobs[ctx.id].lease_owner = "another-worker"
        ctx.lease_lost.wait(30)
        try:
            ctx.effect("report.push", "k3", lambda key: key)
        except LaunchwrightError as error:
            codes.append(error.code)

    worker = build(driver, [taken])
    enqueue(worker, "sync.taken", {})
    worker.run_once()
    assert (codes, driver.effects.rows) == (["queue.lease.lost"], {})


@pytest.mark.parametrize("signum", [signal.SIGTERM, signal.SIGHUP])
def test_drains_on_a_stop_signal_and_claims_no_new_job(
    clock: FakeClock, build: Build, signum: signal.Signals
) -> None:
    driver = FakeQueueDriver(clock)
    ran: list[int] = []

    @job("sync.step")
    def step(p: dict[str, int], ctx: SyncJobContext) -> None:
        os.kill(os.getpid(), signum)
        ran.append(p["n"])

    worker = build(driver, [step])
    first = enqueue(worker, "sync.step", {"n": 1})
    second = enqueue(worker, "sync.step", {"n": 2})
    before = signal.getsignal(signum)
    worker.run()
    assert (ran, worker.stopping) == ([1], True)
    assert (driver.jobs[first].state, driver.jobs[second].state) == ("succeeded", "queued")
    assert signal.getsignal(signum) == before


@pytest.fixture(
    params=[signal.default_int_handler, signal.SIG_IGN, signal.SIG_DFL],
    ids=["handled", "ignored", "default"],
)
def sigint(request: pytest.FixtureRequest) -> Iterator[None]:
    """A process that a shell starts in the background inherits an ignored SIGINT, as the jobs
    of a CI runner do."""
    before = signal.signal(signal.SIGINT, request.param)
    yield
    signal.signal(signal.SIGINT, before)


@pytest.mark.usefixtures("sigint")
def test_gives_up_a_job_that_outlasts_the_drain(
    clock: FakeClock, build: Build, caplog: pytest.LogCaptureFixture
) -> None:
    driver = FakeQueueDriver(clock)
    after: list[str] = []

    @job("sync.slow")
    def slow(p: dict[str, Any], ctx: SyncJobContext) -> None:
        # A signal handler can run after the clock moves, so the drain starts by a direct call.
        worker.stop()
        clock.set("2026-01-01T00:00:06Z")
        ctx.lease_lost.wait(30)
        after.append("the handler went on")

    worker = build(driver, [slow], drain_s=5)
    job_id = enqueue(worker, "sync.slow", {})
    worker.run()
    assert (after, driver.jobs[job_id].state) == ([], "running")
    assert "queue.worker.drain_timeout" in caplog.text


def test_never_interrupts_a_handler_that_returned_at_the_drain_deadline(
    clock: FakeClock, build: Build
) -> None:
    driver = FakeQueueDriver(clock)

    @job("sync.edge")
    def edge(p: dict[str, Any], ctx: SyncJobContext) -> dict[str, int]:
        worker.stop()
        clock.set("2026-01-01T00:00:06Z")
        return {"done": 1}

    worker = build(driver, [edge], drain_s=5, heartbeat_ms=None)
    job_id = enqueue(worker, "sync.edge", {})
    worker.run_once()
    interrupted = worker._interrupt_handler()
    stored = driver.jobs[job_id]
    assert (interrupted, stored.state, stored.result) == (False, "succeeded", {"done": 1})


def test_logs_an_interrupt_that_reaches_no_thread(
    clock: FakeClock, build: Build, caplog: pytest.LogCaptureFixture
) -> None:
    worker = build(FakeQueueDriver(clock), [])
    # No thread has this id, so the interrupt reaches nothing.
    worker._handler_thread = 2**40
    assert worker._interrupt_handler() is False
    assert "queue.worker.interrupt_failed" in caplog.text


def test_sets_lease_lost_when_the_lease_runs_out_without_a_renewal(
    clock: FakeClock, build: Build
) -> None:
    driver = FakeQueueDriver(clock)
    driver.heartbeat_error = OSError("the database is down")
    seen: list[bool] = []

    @job("sync.cut")
    def cut(p: dict[str, Any], ctx: SyncJobContext) -> None:
        clock.set("2026-01-01T00:00:31Z")
        seen.append(ctx.lease_lost.wait(30))

    worker = build(driver, [cut])
    enqueue(worker, "sync.cut", {})
    worker.run_once()
    assert seen == [True]


def test_releases_a_job_that_did_not_start_during_the_drain(
    clock: FakeClock, build: Build
) -> None:
    driver = FakeQueueDriver(clock)

    @job("sync.idle")
    def idle(p: dict[str, Any], ctx: SyncJobContext) -> None:
        raise AssertionError("a released job never runs")

    worker = build(driver, [idle])

    ids: list[str] = []

    async def wait_job(
        lanes: list[str] | None,
        kinds: list[str],
        owner: str,
        lease_ms: int,
        timeout_s: float,
        **filters: Any,
    ) -> ClaimedJob | None:
        ids.append(await driver.enqueue("sync.idle", {}, tenant_id=None))
        [claimed] = await driver.claim(kinds, owner, lease_ms, 1)
        worker.stop()
        return claimed

    driver.wait_job = wait_job  # type: ignore[attr-defined]
    worker.run(signals=False)
    stored = driver.jobs[ids[0]]
    assert (stored.state, stored.job.attempts) == ("queued", 0)


def test_waits_one_poll_interval_after_wait_job_fails(clock: FakeClock, build: Build) -> None:
    driver = FakeQueueDriver(clock)

    @job("sync.down")
    def down(p: dict[str, Any], ctx: SyncJobContext) -> None:
        return None

    worker = build(driver, [down])
    waits: list[float | None] = []

    class Recorded(threading.Event):
        def wait(self, timeout: float | None = None) -> bool:
            waits.append(timeout)
            return super().wait(0)

    async def wait_job(
        lanes: list[str] | None,
        kinds: list[str],
        owner: str,
        lease_ms: int,
        timeout_s: float,
        **filters: Any,
    ) -> ClaimedJob | None:
        raise LaunchwrightError("queue.rabbitmq.connect", "the broker is down")

    driver.wait_job = wait_job  # type: ignore[attr-defined]
    worker._stopping = Recorded()
    worker._idle()
    assert waits == [worker.poll_ms / 1000]


def test_takes_no_wake_message_while_it_has_no_job(clock: FakeClock, build: Build) -> None:
    driver = FakeQueueDriver(clock)
    worker = build(driver, [])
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

    class Instant(threading.Event):
        def wait(self, timeout: float | None = None) -> bool:
            return super().wait(0)

    driver.wait_job = wait_job  # type: ignore[attr-defined]
    worker._stopping = Instant()
    worker._idle()
    assert calls == []


def test_skips_the_claim_while_before_claim_returns_false(clock: FakeClock, build: Build) -> None:
    driver = FakeQueueDriver(clock)
    open_gate: list[bool] = [False]

    @job("sync.gated")
    def gated(p: dict[str, Any], ctx: SyncJobContext) -> None:
        return None

    worker = build(driver, [gated], before_claim=lambda: open_gate[0])
    job_id = enqueue(worker, "sync.gated", {})
    closed = worker.run_once()
    open_gate[0] = True
    assert (closed, worker.run_once(), driver.jobs[job_id].state) == (0, 1, "succeeded")


def test_calls_on_idle_after_a_pass_that_claimed_no_job(clock: FakeClock, build: Build) -> None:
    driver = FakeQueueDriver(clock)
    idles: list[int] = []

    @job("sync.none")
    def none(p: dict[str, Any], ctx: SyncJobContext) -> None:
        return None

    workers: list[SyncWorker] = []

    def idle() -> None:
        idles.append(len(idles))
        workers[0].stop()

    workers.append(build(driver, [none], on_idle=idle))
    workers[0].run(signals=False)
    assert idles == [0]


def test_calls_beat_with_the_job_context_after_each_renewal(
    clock: FakeClock, build: Build
) -> None:
    driver = FakeQueueDriver(clock)
    beats: list[str] = []
    seen = threading.Event()

    def beat(ctx: SyncJobContext) -> None:
        beats.append(ctx.id)
        seen.set()

    @job("sync.long")
    def long(p: dict[str, Any], ctx: SyncJobContext) -> None:
        seen.wait(30)

    worker = build(driver, [long], beat=beat)
    job_id = enqueue(worker, "sync.long", {})
    worker.run_once()
    assert (beats[0], driver.jobs[job_id].state) == (job_id, "succeeded")


def test_logs_a_failed_hook_and_keeps_the_worker_running(
    clock: FakeClock, build: Build, caplog: pytest.LogCaptureFixture
) -> None:
    driver = FakeQueueDriver(clock)

    def broken() -> bool:
        raise RuntimeError("config store down")

    @job("sync.safe")
    def safe(p: dict[str, Any], ctx: SyncJobContext) -> None:
        return None

    worker = build(driver, [safe], before_claim=broken)
    enqueue(worker, "sync.safe", {})
    assert worker.run_once() == 0
    assert "queue.worker.hook_failed hook=before_claim" in caplog.text


def test_reads_the_state_that_an_earlier_run_saved(clock: FakeClock, build: Build) -> None:
    driver = FakeQueueDriver(clock)
    seen: list[Any] = []

    @job("sync.steps")
    def steps(p: dict[str, Any], ctx: SyncJobContext) -> None:
        seen.append(ctx.state)
        if ctx.state is None:
            ctx.save_state({"step": 1})
            ctx.wait_for("step.done:1")

    worker = build(driver, [steps])
    job_id = enqueue(worker, "sync.steps", {})
    worker.run_once()
    worker.runner.run(driver.resume("step.done:1"))
    worker.run_once()
    assert (seen, driver.jobs[job_id].state) == ([None, {"step": 1}], "succeeded")


def test_claims_a_job_of_one_of_its_affinities(clock: FakeClock, build: Build) -> None:
    driver = FakeQueueDriver(clock)

    @job("sync.host")
    def host(p: dict[str, Any], ctx: SyncJobContext) -> None:
        return None

    worker = build(driver, [host], affinity={"h1", "h2"})
    job_id = worker.runner.run(driver.enqueue("sync.host", {}, tenant_id=None, affinity="h2"))
    assert (worker.run_once(), driver.jobs[job_id].state) == (1, "succeeded")


def test_claims_a_waiting_job_after_the_affinity_function_adds_its_value(
    clock: FakeClock, build: Build
) -> None:
    driver = FakeQueueDriver(clock)
    hosts: list[set[str]] = [{"h1"}]

    @job("sync.host")
    def host(p: dict[str, Any], ctx: SyncJobContext) -> None:
        return None

    worker = build(driver, [host], affinity=lambda: hosts[0])
    job_id = worker.runner.run(driver.enqueue("sync.host", {}, tenant_id=None, affinity="h2"))
    before = worker.run_once()
    hosts[0] = {"h2"}
    assert (before, worker.run_once(), driver.jobs[job_id].state) == (0, 1, "succeeded")


@pytest.mark.parametrize(
    "result",
    [[""], ["x" * 201], [f"h{i}" for i in range(1001)], [7]],
    ids=["empty value", "long value", "1001 values", "not a string"],
)
def test_logs_a_bad_affinity_result_and_skips_the_claim(
    clock: FakeClock, build: Build, caplog: pytest.LogCaptureFixture, result: list[Any]
) -> None:
    driver = FakeQueueDriver(clock)

    @job("sync.host")
    def host(p: dict[str, Any], ctx: SyncJobContext) -> None:
        return None

    worker = build(driver, [host], affinity=lambda: result)
    enqueue(worker, "sync.host", {})
    assert worker.run_once() == 0
    assert "queue.worker.hook_failed hook=affinity" in caplog.text


def test_logs_an_affinity_function_error_and_skips_the_claim(
    clock: FakeClock, build: Build, caplog: pytest.LogCaptureFixture
) -> None:
    driver = FakeQueueDriver(clock)

    def broken() -> set[str]:
        raise RuntimeError("host cache empty")

    @job("sync.host")
    def host(p: dict[str, Any], ctx: SyncJobContext) -> None:
        return None

    worker = build(driver, [host], affinity=broken)
    enqueue(worker, "sync.host", {})
    assert worker.run_once() == 0
    assert "queue.worker.hook_failed hook=affinity" in caplog.text


@pytest.mark.parametrize(
    "affinity",
    ["", ["x" * 201], [f"h{i}" for i in range(1001)], [7]],
    ids=["empty value", "long value", "1001 values", "not a string"],
)
def test_refuses_a_bad_affinity_at_construction(
    clock: FakeClock, build: Build, affinity: Any
) -> None:
    with pytest.raises(LaunchwrightError) as caught:
        build(FakeQueueDriver(clock), [], affinity=affinity)
    assert caught.value.code == "queue.worker.affinity"


def test_starts_no_heartbeat_thread_without_a_heartbeat_interval(
    clock: FakeClock, build: Build
) -> None:
    driver = FakeQueueDriver(clock)
    threads: list[list[str]] = []

    @job("sync.quiet")
    def quiet(p: dict[str, Any], ctx: SyncJobContext) -> None:
        threads.append([t.name for t in threading.enumerate() if t.name.startswith("lw-heartbeat")])

    worker = build(driver, [quiet], heartbeat_ms=None)
    job_id = enqueue(worker, "sync.quiet", {})
    worker.run_once()
    assert (threads, driver.jobs[job_id].state) == ([[]], "succeeded")


def test_runs_a_def_handler_in_the_tenant_of_its_job(clock: FakeClock, build: Build) -> None:
    driver = FakeQueueDriver(clock)
    tenant = "0190f0f0-0000-7000-8000-0000000000a1"
    seen: list[str | None] = []

    @job("sync.parent")
    def parent(p: dict[str, Any], ctx: SyncJobContext) -> None:
        seen.append(current_tenant())
        ctx.runner.run(driver.enqueue("sync.child", {}, tenant_id=None))

    worker = build(driver, [parent])
    with as_tenant(tenant):
        enqueue(worker, "sync.parent", {})
    enqueue(worker, "sync.parent", {})
    assert [worker.run_once(), worker.run_once(), current_tenant()] == [1, 1, None]
    children = [f.job.tenant_id for f in driver.jobs.values() if f.job.kind == "sync.child"]
    assert (seen, children) == ([tenant, None], [tenant, None])
