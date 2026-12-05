"""The controls of a job context: ``wait_for``, ``check`` and ``cancel_requested``."""

from __future__ import annotations

import logging
from typing import Any

import pytest
from launchwright.kernel import LaunchwrightError, SyncRunner
from launchwright.queue import (
    EffectBegun,
    FakeQueueDriver,
    JobContext,
    SyncJobContext,
    WaitFor,
    Worker,
    WorkerOptions,
    job,
    settled_event,
)
from launchwright.testing import FakeClock


def context() -> SyncJobContext:
    return SyncJobContext(
        id="j1",
        kind="report.send",
        attempts=1,
        max_attempts=5,
        tenant_id=None,
        last_error=None,
        log=logging.getLogger("test"),
        owner="w1",
        runner=SyncRunner("test-context"),
    )


def test_wait_for_raises_the_wait_with_its_timeout() -> None:
    ctx = context()
    with pytest.raises(WaitFor) as forever:
        ctx.wait_for("gpu.done:1")
    with pytest.raises(WaitFor) as limited:
        ctx.wait_for("gpu.done:2", timeout=1.5)
    assert (forever.value.event, forever.value.after_ms) == ("gpu.done:1", None)
    assert (limited.value.event, limited.value.after_ms) == ("gpu.done:2", 1_500)


def test_check_raises_a_lost_lease_before_a_cancel_request() -> None:
    ctx = context()
    ctx.check()
    ctx.cancel.set()
    with pytest.raises(LaunchwrightError) as cancelled:
        ctx.check()
    ctx.lease_lost.set()
    with pytest.raises(LaunchwrightError) as lost:
        ctx.check()
    assert (ctx.cancel_requested, cancelled.value.code, lost.value.code) == (
        True,
        "queue.job.cancelled",
        "queue.lease.lost",
    )


async def test_settles_a_split_effect_in_a_later_call_of_the_handler(clock: FakeClock) -> None:
    driver = FakeQueueDriver(clock)
    runs: list[EffectBegun] = []

    @job("report.send")
    async def publish(p: dict[str, Any], ctx: JobContext) -> Any:
        begun = await ctx.effect_begin("report.push", "k1", payload={"title": "hi"})
        runs.append(begun)
        if len(runs) == 1:
            ctx.wait_for("upload.done:k1")
        return await ctx.effect_settle("report.push", "k1", {"id": "r-9"})

    worker = Worker(driver, [publish], WorkerOptions(clock=clock))
    job_id = await driver.enqueue("report.send", {}, tenant_id=None)
    await worker.run_once()
    submitted = next(iter(driver.effects.rows.values()))
    await driver.resume("upload.done:k1")
    await worker.run_once()
    stored, row = driver.jobs[job_id], driver.effects.rows[submitted.id]
    assert ([b.id for b in runs], [b.done for b in runs]) == ([row.id, row.id], [False, False])
    assert (submitted.state, row.state, row.calls, stored.result) == (
        "submitted",
        "confirmed",
        1,
        {"id": "r-9"},
    )


async def test_returns_the_saved_result_of_a_settled_split_effect(clock: FakeClock) -> None:
    driver = FakeQueueDriver(clock)
    found: list[EffectBegun] = []

    @job("report.send")
    async def publish(p: dict[str, Any], ctx: JobContext) -> Any:
        begun = await ctx.effect_begin("report.push", "k2")
        found.append(begun)
        if not begun.done:
            await ctx.effect_settle("report.push", "k2", {"id": "r-1"})
        return None

    worker = Worker(driver, [publish], WorkerOptions(clock=clock, concurrency=1))
    for _ in range(2):
        await driver.enqueue("report.send", {}, tenant_id=None)
        await worker.run_once()
    assert [(b.done, b.result) for b in found] == [(False, None), (True, {"id": "r-1"})]


async def test_waits_for_reconcile_after_an_unclear_settle(clock: FakeClock) -> None:
    driver = FakeQueueDriver(clock)

    @job("report.send")
    async def publish(p: dict[str, Any], ctx: JobContext) -> Any:
        await ctx.effect_begin("report.push", "k3")
        return await ctx.effect_settle("report.push", "k3", error=TimeoutError("no answer"))

    worker = Worker(driver, [publish], WorkerOptions(clock=clock))
    job_id = await driver.enqueue("report.send", {}, tenant_id=None)
    await worker.run_once()
    row = next(iter(driver.effects.rows.values()))
    stored = driver.jobs[job_id]
    assert (row.state, stored.state, stored.lease_owner) == (
        "uncertain",
        "waiting",
        settled_event(row.id),
    )
