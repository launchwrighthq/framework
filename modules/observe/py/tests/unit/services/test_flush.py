import logging
from collections.abc import AsyncIterator
from typing import Any, cast

import pytest
from launchwright.kernel import ManagerConfig
from launchwright.observe import (
    ErrorManager,
    FakeErrorTracker,
    FakeLogDriver,
    FakeMetricsDriver,
    LogManager,
    MetricsManager,
    ObserveFlush,
)
from launchwright.testing import FakeClock


def managers(metrics: dict[str, Any]) -> tuple[MetricsManager, ErrorManager]:
    return (
        MetricsManager(ManagerConfig(default="fake", drivers={"fake": metrics})),
        ErrorManager(ManagerConfig(default="fake")),
    )


@pytest.fixture
async def started() -> AsyncIterator[list[ObserveFlush]]:
    """The flushes that a test starts. Each one stops at teardown."""
    flushes: list[ObserveFlush] = []
    yield flushes
    for flush in flushes:
        await flush.stop()


def start(
    started: list[ObserveFlush],
    clock: FakeClock,
    metrics: MetricsManager,
    errors: ErrorManager,
    logs: LogManager | None = None,
) -> ObserveFlush:
    flush = ObserveFlush(metrics, errors, clock, logs)
    flush.start()
    started.append(flush)
    return flush


def fake(metrics: MetricsManager) -> FakeMetricsDriver:
    return cast(FakeMetricsDriver, metrics.driver())


async def test_flushes_a_built_metrics_driver_at_its_interval(
    clock: FakeClock, started: list[ObserveFlush]
) -> None:
    metrics, errors = managers({"intervalMs": 50})
    start(started, clock, metrics, errors)
    driver = fake(metrics)
    driver.counter("jobs")
    await clock.advance(0.04)
    assert driver.series == []
    await clock.advance(0.02)
    assert [(s.name, s.value) for s in driver.series] == [("jobs", 1)]


async def test_flushes_a_driver_built_before_the_start(
    clock: FakeClock, started: list[ObserveFlush]
) -> None:
    metrics, errors = managers({"intervalMs": 50})
    driver = fake(metrics)
    driver.gauge("queue.depth", 4)
    start(started, clock, metrics, errors)
    await clock.advance(0.05)
    assert [(s.name, s.value) for s in driver.series] == [("queue.depth", 4)]


async def test_builds_no_metrics_driver_that_no_caller_built(
    clock: FakeClock, started: list[ObserveFlush]
) -> None:
    metrics, errors = managers({"intervalMs": 50})
    start(started, clock, metrics, errors)
    await clock.advance(1)
    assert metrics.built() == {}


async def test_logs_a_failed_flush_and_keeps_the_timer(
    clock: FakeClock, started: list[ObserveFlush], caplog: pytest.LogCaptureFixture
) -> None:
    metrics, errors = managers({"intervalMs": 50})
    start(started, clock, metrics, errors)
    driver = fake(metrics)
    driver.failures = 1
    driver.counter("jobs")
    await clock.advance(0.05)
    driver.counter("jobs", 3)
    await clock.advance(0.05)
    failed = [r for r in caplog.records if r.getMessage() == "observe.metrics.flush_failed"]
    assert [(r.name, r.levelno, cast(Any, r).driver, cast(Any, r).code) for r in failed] == [
        ("launchwright.observe", logging.WARNING, "fake", "observe.metrics.send")
    ]
    assert [(s.name, s.value) for s in driver.series] == [("jobs", 3)]


async def test_flushes_each_built_metrics_driver_and_error_tracker_at_stop(
    clock: FakeClock,
) -> None:
    metrics, errors = managers({"intervalMs": 0})
    flush = ObserveFlush(metrics, errors, clock)
    flush.start()
    driver = fake(metrics)
    tracker = cast(FakeErrorTracker, errors.driver())
    driver.counter("jobs", 2)
    await flush.stop()
    assert ([(s.name, s.value) for s in driver.series], tracker.flushes) == ([("jobs", 2)], 1)


async def test_logs_a_failed_stop_flush_and_flushes_the_rest(
    clock: FakeClock, caplog: pytest.LogCaptureFixture
) -> None:
    metrics, errors = managers({"intervalMs": 0})
    flush = ObserveFlush(metrics, errors, clock)
    flush.start()
    driver = fake(metrics)
    driver.failures = 1
    driver.counter("jobs")
    tracker = cast(FakeErrorTracker, errors.driver())
    await flush.stop()
    failed = [r.getMessage() for r in caplog.records if r.name == "launchwright.observe"]
    assert (failed, tracker.flushes) == (["observe.metrics.flush_failed"], 1)


async def test_flushes_each_built_log_driver_at_stop(clock: FakeClock) -> None:
    metrics, errors = managers({"intervalMs": 0})
    logs = LogManager(ManagerConfig(default="fake"))
    flush = ObserveFlush(metrics, errors, clock, logs)
    flush.start()
    driver = cast(FakeLogDriver, logs.driver())
    await flush.stop()
    assert driver.flushes == 1


async def test_logs_a_failed_log_flush_at_stop_and_flushes_the_errors(
    clock: FakeClock, caplog: pytest.LogCaptureFixture
) -> None:
    metrics, errors = managers({"intervalMs": 0})
    logs = LogManager(ManagerConfig(default="fake"))
    flush = ObserveFlush(metrics, errors, clock, logs)
    flush.start()
    cast(FakeLogDriver, logs.driver()).flush_failures = 1
    tracker = cast(FakeErrorTracker, errors.driver())
    await flush.stop()
    failed = [r for r in caplog.records if r.getMessage() == "observe.logs.flush_failed"]
    assert [(cast(Any, r).driver, cast(Any, r).code) for r in failed] == [
        ("fake", "observe.log.send")
    ]
    assert tracker.flushes == 1
