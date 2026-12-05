"""The reconciler on the fake driver: done, not done, unknown and escalation."""

from __future__ import annotations

import hashlib
from typing import Any

import pytest
from launchwright.kernel import EventBus, LaunchwrightError
from launchwright.queue import (
    ESCALATED,
    RECONCILE_TASK,
    Done,
    Effect,
    FakeQueueDriver,
    IntervalRunner,
    JobContext,
    NotDone,
    QueueManager,
    Reconciled,
    Reconciler,
    ReconcilerDef,
    Unknown,
    Worker,
    WorkerOptions,
    job,
    reconcile_lock,
    reconciler,
)
from launchwright.testing import FakeClock


class Unclear(Exception):
    """A timeout: the report may exist."""


def setup(clock: FakeClock, calls: list[str]) -> tuple[FakeQueueDriver, Worker, str]:
    driver = FakeQueueDriver(clock)

    def send(key: str) -> dict[str, str]:
        calls.append(key)
        if len(calls) == 1:
            raise Unclear("timeout")
        return {"id": f"new-{len(calls)}"}

    @job("report.send")
    async def publish(p: dict[str, Any], ctx: JobContext) -> Any:
        return await ctx.effect("report.push", "k", send, payload={"title": "hi"})

    return driver, Worker(driver, [publish], WorkerOptions(clock=clock)), "report.send"


def make(
    driver: FakeQueueDriver, checks: list[ReconcilerDef], clock: FakeClock, **options: Any
) -> Reconciler:
    return Reconciler(driver.effects, driver.resume, checks, clock=clock, **options)


async def test_confirms_a_done_effect_and_the_job_returns_the_saved_result(
    clock: FakeClock,
) -> None:
    calls: list[str] = []
    driver, worker, kind = setup(clock, calls)
    job_id = await driver.enqueue(kind, {}, tenant_id=None)
    await worker.run_once()

    titles: list[str] = []

    @reconciler("report.push")
    def found(effect: Effect) -> Reconciled:
        titles.append(effect.payload["title"])
        return Done({"id": "found-1"})

    assert await make(driver, [found], clock).run_once() == 1
    await worker.run_once()
    stored = driver.jobs[job_id]
    assert (stored.state, stored.result) == ("succeeded", {"id": "found-1"})
    assert (calls, titles) == (["k"], ["hi"])


async def test_fails_a_not_done_effect_and_the_job_calls_once_more(clock: FakeClock) -> None:
    calls: list[str] = []
    driver, worker, kind = setup(clock, calls)
    job_id = await driver.enqueue(kind, {}, tenant_id=None)
    await worker.run_once()

    @reconciler("report.push")
    async def missing(effect: Effect) -> Reconciled:
        return NotDone()

    await make(driver, [missing], clock).run_once()
    await worker.run_once()
    assert (driver.jobs[job_id].result, calls) == ({"id": "new-2"}, ["k", "k"])


async def test_escalates_after_max_checks_of_unknown(clock: FakeClock) -> None:
    calls: list[str] = []
    driver, worker, kind = setup(clock, calls)
    await driver.enqueue(kind, {}, tenant_id=None)
    await worker.run_once()
    events = EventBus()
    seen: list[dict[str, Any]] = []
    events.on(ESCALATED, seen.append)

    @reconciler("report.push")
    def unsure(effect: Effect) -> Reconciled:
        return Unknown()

    pass_ = make(driver, [unsure], clock, max_checks=3, events=events)
    for _ in range(3):
        await pass_.run_once()
        await clock.advance(3_600)
    [effect] = driver.effects.rows.values()
    assert (effect.state, effect.checks, effect.next_check_at) == ("uncertain", 3, None)
    assert [e["checks"] for e in seen] == [3]
    assert await pass_.run_once() == 0


async def test_escalates_an_effect_that_no_pass_has_a_check_for_after_orphan_seconds(
    clock: FakeClock,
) -> None:
    driver, worker, kind = setup(clock, [])
    await driver.enqueue(kind, {}, tenant_id=None)
    await worker.run_once()
    events = EventBus()
    seen: list[dict[str, Any]] = []
    events.on(ESCALATED, seen.append)
    pass_ = make(driver, [], clock, orphan_s=60, events=events)
    assert await pass_.run_once() == 0
    await clock.advance(61)
    assert await pass_.run_once() == 1
    [effect] = driver.effects.rows.values()
    assert (effect.state, effect.checks, effect.next_check_at) == ("uncertain", 1, None)
    reason = "no check is registered for the effect name"
    found = {"id": effect.id, "name": "report.push", "key": "k", "job_id": effect.job_id}
    assert seen == [{**found, "checks": 1, "reason": reason}]
    assert [e.id for e in await driver.effects.escalated(100)] == [effect.id]
    assert (await pass_.run_once(), len(seen)) == (0, 1)


async def test_leaves_an_effect_whose_check_another_runtime_registers_to_that_pass(
    clock: FakeClock,
) -> None:
    driver, worker, kind = setup(clock, [])
    job_id = await driver.enqueue(kind, {}, tenant_id=None)
    await worker.run_once()

    @reconciler("other.report")
    def other(effect: Effect) -> Reconciled:
        return Done({"id": "other"})

    @reconciler("report.push")
    def found(effect: Effect) -> Reconciled:
        return Done({"id": "found"})

    assert await make(driver, [other], clock).run_once() == 0
    [effect] = driver.effects.rows.values()
    assert (effect.state, effect.checks) == ("uncertain", 0)
    assert await make(driver, [found], clock).run_once() == 1
    await worker.run_once()
    assert driver.jobs[job_id].result == {"id": "found"}


async def test_claims_a_due_effect_so_a_second_pass_skips_it_during_the_check(
    clock: FakeClock,
) -> None:
    driver, worker, kind = setup(clock, [])
    await driver.enqueue(kind, {}, tenant_id=None)
    await worker.run_once()
    second: list[int] = []

    @reconciler("report.push")
    async def not_done(effect: Effect) -> Reconciled:
        return NotDone()

    other = make(driver, [not_done], clock)

    @reconciler("report.push")
    async def slow(effect: Effect) -> Reconciled:
        second.append(await other.run_once())
        return Unknown()

    assert await make(driver, [slow], clock).run_once() == 1
    [effect] = driver.effects.rows.values()
    assert (second, effect.state, effect.checks) == ([0], "uncertain", 1)


def test_names_one_leader_lock_per_set_of_checks_in_any_order() -> None:
    digest = hashlib.sha256(b"a.y\nb.x").hexdigest()[:12]
    assert reconcile_lock(["b.x", "a.y"]) == f"{RECONCILE_TASK}:{digest}"
    assert reconcile_lock(["a.y"]) != reconcile_lock(["a.y", "b.x"])


async def test_runs_the_pass_as_an_interval_task_at_the_configured_seconds() -> None:
    effects = {"reconcileSeconds": 12, "orphanSeconds": 45}
    manager = QueueManager({"default": "fake", "effects": effects})
    runner = IntervalRunner()
    found = manager.reconciler([])
    found.schedule(runner)
    assert (found.every_s, found.orphan_s, runner.names) == (12, 45, [RECONCILE_TASK])
    assert await runner.tick(RECONCILE_TASK) == "ran"


async def test_settles_an_uncertain_effect_by_an_operator_decision(clock: FakeClock) -> None:
    calls: list[str] = []
    driver, worker, kind = setup(clock, calls)
    job_id = await driver.enqueue(kind, {}, tenant_id=None)
    await worker.run_once()
    [effect] = driver.effects.rows.values()
    pass_ = make(driver, [], clock)
    await pass_.decide(effect.id, Done({"id": "by-hand"}))
    with pytest.raises(LaunchwrightError) as again:
        await pass_.decide(effect.id, NotDone())
    await worker.run_once()
    stored = driver.jobs[job_id]
    assert (stored.state, stored.result, calls, again.value.code) == (
        "succeeded",
        {"id": "by-hand"},
        ["k"],
        "queue.effect.state",
    )


async def test_decides_an_effect_through_the_manager() -> None:
    manager = QueueManager({"default": "fake"})
    driver = manager.driver()
    assert isinstance(driver, FakeQueueDriver)
    job_id = await driver.enqueue("report.send", {}, tenant_id=None)
    await driver.claim(["report.send"], "w1", 30_000, 1)
    submitted = await driver.effects.submit(
        "e1", job_id, "w1", "report.push", "k", "manual", {}, ["reserved"]
    )
    assert submitted is not None
    await driver.effects.uncertain("e1", "TimeoutError: no answer")
    await manager.decide_effect("e1", NotDone())
    row = driver.effects.rows["e1"]
    assert (row.state, row.last_error) == ("failed", "reconcile: not done")
