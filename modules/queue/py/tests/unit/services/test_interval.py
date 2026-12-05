"""The Python interval runner without a database: outcomes, overlap and the timer."""

import asyncio

import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.queue import IntervalRunner
from launchwright.testing import FakeClock


async def test_reports_ran_for_a_sync_and_an_async_task() -> None:
    runner = IntervalRunner()
    seen: list[str] = []

    async def pull() -> None:
        seen.append("async")

    runner.every("a.pull", 5, pull)
    runner.every("a.push", 5, lambda: seen.append("sync"))
    assert (await runner.tick("a.pull"), await runner.tick("a.push")) == ("ran", "ran")
    assert seen == ["async", "sync"]


async def test_reports_failed_and_runs_the_next_tick() -> None:
    runner = IntervalRunner()
    runs: list[int] = []

    def flaky() -> None:
        runs.append(len(runs))
        if len(runs) == 1:
            raise RuntimeError("boom")

    runner.every("a.flaky", 5, flaky)
    assert [await runner.tick("a.flaky"), await runner.tick("a.flaky")] == ["failed", "ran"]


async def test_reports_busy_while_the_previous_run_is_open() -> None:
    runner = IntervalRunner()
    gate = asyncio.Event()

    async def slow() -> None:
        await gate.wait()

    runner.every("a.slow", 5, slow)
    first = asyncio.create_task(runner.tick("a.slow"))
    await asyncio.sleep(0)
    assert await runner.tick("a.slow") == "busy"
    gate.set()
    assert await first == "ran"


async def test_reports_not_ready_before_the_app_is_ready() -> None:
    ready = False
    runner = IntervalRunner(ready=lambda: ready)
    runner.every("a.gated", 5, lambda: None)
    assert await runner.tick("a.gated") == "not_ready"
    ready = True
    assert await runner.tick("a.gated") == "ran"


def test_refuses_a_duplicate_name_and_a_bad_interval() -> None:
    runner = IntervalRunner()
    runner.every("a.one", 5, lambda: None)
    codes = []
    for name, every in (("a.one", 5.0), ("a.two", 0.0)):
        with pytest.raises(LaunchwrightError) as caught:
            runner.every(name, every, lambda: None)
        codes.append(caught.value.code)
    assert codes == ["queue.interval.duplicate", "queue.interval.every"]


async def test_ticks_each_task_on_its_interval_until_stop(clock: FakeClock) -> None:
    runner = IntervalRunner(clock=clock)
    runs: list[float] = []

    async def tick() -> None:
        runs.append(clock.timestamp())

    runner.every("a.tick", 10, tick, at_start=True)
    stop = asyncio.Event()
    serve = asyncio.create_task(runner.serve(stop))
    await asyncio.sleep(0)
    for _ in range(2):
        await clock.advance(10)
    stop.set()
    await serve
    start = runs[0]
    assert runs == [start, start + 10, start + 20]


async def test_reads_a_callable_interval_before_each_wait(clock: FakeClock) -> None:
    runner = IntervalRunner(clock=clock)
    every = [10.0]
    runs: list[float] = []

    async def tick() -> None:
        runs.append(clock.timestamp())
        every[0] = 30.0

    runner.every("a.live", lambda: every[0], tick, at_start=True)
    stop = asyncio.Event()
    serve = asyncio.create_task(runner.serve(stop))
    await asyncio.sleep(0)
    await clock.advance(10)
    await clock.advance(30)
    stop.set()
    await serve
    start = runs[0]
    assert runs == [start, start + 10, start + 40]


def test_keeps_the_last_good_interval_when_the_callable_gives_a_bad_one() -> None:
    runner = IntervalRunner()
    every = [5.0]
    runner.every("a.live", lambda: every[0], lambda: None)
    every[0] = 0.0
    bad = runner.interval("a.live")
    every[0] = 7.0
    assert (bad, runner.interval("a.live")) == (5.0, 7.0)


def test_keeps_the_last_good_interval_when_the_callable_raises() -> None:
    runner = IntervalRunner()
    settings: dict[str, float] = {"every": 5.0}
    runner.every("a.live", lambda: settings["every"], lambda: None)
    del settings["every"]
    assert runner.interval("a.live") == 5.0
