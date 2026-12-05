import asyncio
import logging
from collections.abc import Iterator
from typing import Any, cast

import pytest
from launchwright.kernel import ManagerConfig
from launchwright.observe import (
    ErrorCapture,
    ErrorManager,
    FakeErrorTracker,
    LogManager,
    ObserveSettings,
    setup,
    start_capture,
    stop_capture,
)
from launchwright.testing import FakeClock

from ...support.logging_state import kept_logging


@pytest.fixture(autouse=True)
def restore_logging() -> Iterator[None]:
    with kept_logging():
        yield


@pytest.fixture
def errors() -> ErrorManager:
    return ErrorManager(ManagerConfig(default="fake"))


def tracker(errors: ErrorManager) -> FakeErrorTracker:
    return cast(FakeErrorTracker, errors.driver())


def started(errors: ErrorManager, limit: int = 1000) -> ErrorCapture:
    capture = ErrorCapture(errors, limit=limit)
    start_capture(capture)
    setup("reports.worker", LogManager(ManagerConfig(default="fake")), capture=capture)
    return capture


def fail(logger: str, message: str, level: int = logging.ERROR) -> None:
    try:
        raise RuntimeError(message)
    except RuntimeError:
        logging.getLogger(logger).log(
            level, "job %s failed", "j1", exc_info=True, extra={"job_id": "j1"}
        )


async def test_sends_an_error_record_with_exc_info_to_the_tracker(
    errors: ErrorManager, clock: FakeClock
) -> None:
    capture = started(errors)
    fail("acme.jobs", "boom")
    await stop_capture(capture, clock)
    [event] = tracker(errors).events
    assert (event["level"], event["tags"], event["extra"]) == (
        "error",
        {"logger": "acme.jobs", "app": "reports", "process": "worker"},
        {"job_id": "j1"},
    )
    assert [v["value"] for v in event["exception"]["values"]] == ["boom"]


async def test_sends_a_critical_record_as_fatal(errors: ErrorManager, clock: FakeClock) -> None:
    capture = started(errors)
    fail("acme.jobs", "down", logging.CRITICAL)
    await stop_capture(capture, clock)
    assert [e["level"] for e in tracker(errors).events] == ["fatal"]


async def test_skips_a_record_without_exc_info_and_a_record_of_the_observe_logger(
    errors: ErrorManager, clock: FakeClock
) -> None:
    capture = started(errors)
    logging.getLogger("acme.jobs").error("plain refusal")
    fail("launchwright.observe", "send failed")
    fail("acme.jobs", "only a warning", logging.WARNING)
    await stop_capture(capture, clock)
    assert tracker(errors).events == []


async def test_logs_a_failed_capture_with_the_error_code(
    errors: ErrorManager, clock: FakeClock, caplog: pytest.LogCaptureFixture
) -> None:
    capture = started(errors)
    tracker(errors).failures = 1
    fail("acme.jobs", "boom")
    await stop_capture(capture, clock)
    failed = [r for r in caplog.records if r.getMessage() == "observe.errors.capture_failed"]
    assert [(r.name, cast(Any, r).code) for r in failed] == [
        ("launchwright.observe", "observe.errors.send")
    ]


async def test_drops_records_past_a_full_queue_and_logs_the_count_at_stop(
    errors: ErrorManager, clock: FakeClock, caplog: pytest.LogCaptureFixture
) -> None:
    capture = started(errors, limit=2)
    tracker(errors).hold = asyncio.Event()
    for _ in range(5):
        fail("acme.jobs", "boom")
    await clock.advance(0)
    stopping = asyncio.create_task(stop_capture(capture, clock))
    await clock.advance(5)
    await stopping
    dropped = [r for r in caplog.records if r.getMessage() == "observe.errors.dropped"]
    assert ([cast(Any, r).count for r in dropped], tracker(errors).events) == ([5], [])


async def test_waits_drain_seconds_of_the_settings_at_stop(
    errors: ErrorManager, clock: FakeClock
) -> None:
    drain = ObserveSettings.model_validate({"errors": {"drainSeconds": 30}}).errors.drain_seconds
    capture = started(errors)
    tracker(errors).hold = asyncio.Event()
    fail("acme.jobs", "boom")
    await clock.advance(0)
    stopping = asyncio.create_task(stop_capture(capture, clock, drain))
    await clock.advance(5)
    assert not stopping.done()
    await clock.advance(25)
    await stopping
    assert capture not in logging.getLogger().handlers


async def test_leaves_the_root_logger_at_stop(errors: ErrorManager, clock: FakeClock) -> None:
    capture = started(errors)
    assert capture in logging.getLogger().handlers
    await stop_capture(capture, clock)
    assert capture not in logging.getLogger().handlers
