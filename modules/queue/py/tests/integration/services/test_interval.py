"""The interval runner under the leader lock, on the worker database of lw test."""

import uuid
from collections.abc import AsyncIterator

import pytest
from launchwright.queue import (
    RECONCILE_TASK,
    FakeQueueDriver,
    IntervalRunner,
    LeaderLock,
    Reconciler,
    ReconcilerDef,
    Unknown,
    reconcile_lock,
)


@pytest.fixture
async def holder(db_url: str) -> AsyncIterator[LeaderLock]:
    lock = LeaderLock(f"py.interval.{uuid.uuid4().hex[:8]}", db_url)
    yield lock
    await lock.release()


async def test_runs_a_task_only_on_the_process_that_takes_the_leader_lock(
    db_url: str, holder: LeaderLock
) -> None:
    runs: list[int] = []
    runner = IntervalRunner(url=db_url)
    runner.every(holder.name, 30, lambda: runs.append(1))
    assert await holder.acquire() is True
    assert await runner.tick(holder.name) == "not_leader"
    await holder.release()
    assert await runner.tick(holder.name) == "ran"
    assert await holder.acquire() is True
    assert runs == [1]


async def test_holds_the_lock_that_the_task_names_in_place_of_its_name(
    db_url: str, holder: LeaderLock
) -> None:
    runner = IntervalRunner(url=db_url)
    runner.every("py.interval.named", 30, lambda: None, lock=lambda: holder.name)
    assert await holder.acquire() is True
    assert await runner.tick("py.interval.named") == "not_leader"
    await holder.release()
    assert await runner.tick("py.interval.named") == "ran"


async def test_runs_the_reconcile_pass_under_the_lock_of_its_check_names(
    db_url: str, holder: LeaderLock
) -> None:
    driver = FakeQueueDriver()
    check = ReconcilerDef(holder.name, lambda effect: Unknown())
    runner = IntervalRunner(url=db_url)
    Reconciler(driver.effects, driver.resume, [check]).schedule(runner)
    lock = LeaderLock(reconcile_lock([check.name]), db_url)
    assert await lock.acquire() is True
    assert await runner.tick(RECONCILE_TASK) == "not_leader"
    await lock.release()
    assert await runner.tick(RECONCILE_TASK) == "ran"


@pytest.fixture
async def sticky(db_url: str) -> AsyncIterator[IntervalRunner]:
    runner = IntervalRunner(url=db_url, sticky=True)
    yield runner
    await runner.stop()


async def test_keeps_the_lock_between_the_runs_of_a_sticky_runner(
    db_url: str, holder: LeaderLock, sticky: IntervalRunner
) -> None:
    runs: list[int] = []
    sticky.every(holder.name, 30, lambda: runs.append(1))
    assert await sticky.tick(holder.name) == "ran"
    taken_by_other = await holder.acquire()
    assert await sticky.tick(holder.name) == "ran"
    await sticky.stop()
    assert (taken_by_other, await holder.acquire(), runs) == (False, True, [1, 1])
