import asyncio
import time
from datetime import UTC, datetime

import pytest
from launchwright.kernel import Clock, LaunchwrightError
from launchwright.testing import FakeClock


def test_starts_at_the_first_of_january_2026() -> None:
    clock = FakeClock()
    assert clock.now() == datetime(2026, 1, 1, tzinfo=UTC)
    assert clock.timestamp() == datetime(2026, 1, 1, tzinfo=UTC).timestamp()


def test_satisfies_the_kernel_clock_protocol() -> None:
    clock: Clock = FakeClock("2026-03-04T05:06:07Z")
    assert clock.now() == datetime(2026, 3, 4, 5, 6, 7, tzinfo=UTC)


async def test_resolves_a_sleep_when_the_clock_passes_its_deadline() -> None:
    clock = FakeClock()
    task = asyncio.create_task(clock.sleep(10))
    await clock.advance(9)
    assert not task.done()
    await clock.advance(1)
    assert task.done()
    assert clock.now() == datetime(2026, 1, 1, 0, 0, 10, tzinfo=UTC)


async def test_runs_due_sleeps_in_deadline_order() -> None:
    clock = FakeClock()
    woke: list[tuple[str, float]] = []

    async def sleeper(name: str, seconds: float) -> None:
        await clock.sleep(seconds)
        woke.append((name, clock.timestamp() - FakeClock().timestamp()))

    tasks = [asyncio.create_task(sleeper(n, s)) for n, s in (("c", 3), ("a", 1), ("b", 2))]
    await clock.advance(5)
    await asyncio.gather(*tasks)
    assert woke == [("a", 1), ("b", 2), ("c", 3)]
    assert clock.timestamp() - FakeClock().timestamp() == 5


async def test_wakes_a_sleep_that_starts_inside_the_advance_window() -> None:
    clock = FakeClock()
    woke: list[float] = []

    async def chain() -> None:
        await clock.sleep(1)
        await clock.sleep(1)
        woke.append(clock.timestamp() - FakeClock().timestamp())

    task = asyncio.create_task(chain())
    await clock.advance(3)
    assert task.done()
    assert woke == [2]


async def test_finishes_a_30_second_wait_in_under_50_ms() -> None:
    clock = FakeClock()
    started = time.perf_counter()
    task = asyncio.create_task(clock.sleep(30))
    await clock.advance(30)
    await task
    assert time.perf_counter() - started < 0.05


async def test_wakes_due_sleeps_after_set_on_run_due() -> None:
    clock = FakeClock()
    task = asyncio.create_task(clock.sleep(60))
    await asyncio.sleep(0)
    clock.set("2026-01-01T00:02:00Z")
    assert not task.done()
    await clock.run_due()
    assert task.done()
    assert clock.now() == datetime(2026, 1, 1, 0, 2, tzinfo=UTC)


def test_moves_now_by_a_step_in_sync_code() -> None:
    clock = FakeClock()
    clock.step(5)
    assert clock.now() == datetime(2026, 1, 1, 0, 0, 5, tzinfo=UTC)


async def test_wakes_a_sleep_that_a_step_passes_on_run_due() -> None:
    clock = FakeClock()
    task = asyncio.create_task(clock.sleep(5))
    await asyncio.sleep(0)
    clock.step(5)
    assert not task.done()
    await clock.run_due()
    assert task.done()


def test_refuses_a_negative_step() -> None:
    clock = FakeClock()
    with pytest.raises(LaunchwrightError) as caught:
        clock.step(-1)
    assert caught.value.code == "testing.clock"
    assert clock.now() == datetime(2026, 1, 1, tzinfo=UTC)
