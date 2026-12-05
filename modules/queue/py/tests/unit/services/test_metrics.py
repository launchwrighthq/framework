"""The queue gauges on the fake driver: one sample per gauge and kind, and the interval task."""

from __future__ import annotations

from datetime import timedelta

import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.queue import (
    METRICS_LOCK,
    FakeQueueDriver,
    IntervalRunner,
    QueueMetrics,
    QueueSettings,
    schedule_metrics,
)
from launchwright.testing import FakeClock


class Sink:
    def __init__(self) -> None:
        self.samples: list[tuple[str, float, dict[str, str] | None]] = []

    def gauge(self, name: str, value: float, tags: dict[str, str] | None = None) -> None:
        self.samples.append((name, value, tags))


async def test_sends_one_sample_per_gauge_and_kind(clock: FakeClock) -> None:
    driver = FakeQueueDriver(clock)
    dead = await driver.enqueue("mail.send", {}, tenant_id=None)
    await driver.claim(["mail.send"], "w1", 30_000, 1)
    await driver.fail(dead, "RuntimeError: x", None, "w1")
    old = clock.now() - timedelta(seconds=90)
    await driver.enqueue("mail.send", {}, tenant_id=None, run_at=old)
    sink = Sink()
    await QueueMetrics(driver, lambda: ["mail.send", "report.send"], sink).send()
    assert sink.samples == [
        ("queue.depth", 1, {"queue": "mail.send"}),
        ("queue.oldest.age.seconds", 90, {"queue": "mail.send"}),
        ("queue.dead", 1, {"queue": "mail.send"}),
        ("queue.depth", 0, {"queue": "report.send"}),
        ("queue.oldest.age.seconds", 0, {"queue": "report.send"}),
        ("queue.dead", 0, {"queue": "report.send"}),
    ]


async def test_runs_the_gauges_as_an_interval_task_when_enabled(clock: FakeClock) -> None:
    sink = Sink()
    metrics = QueueMetrics(FakeQueueDriver(clock), lambda: ["mail.send"], sink)
    runner = IntervalRunner()
    off = QueueSettings.model_validate({"metrics": {"enabled": False}})
    on = QueueSettings.model_validate({"metrics": {"intervalMs": 15_000}})
    added = (schedule_metrics(runner, metrics, off), schedule_metrics(runner, metrics, on))
    assert (added, runner.names, runner.interval(METRICS_LOCK)) == (
        (False, True),
        [METRICS_LOCK],
        15.0,
    )
    assert await runner.tick(METRICS_LOCK) == "ran"
    assert len(sink.samples) == 3


def test_refuses_a_driver_without_stats() -> None:
    class NoStats:
        name = "sqs"

    with pytest.raises(LaunchwrightError) as caught:
        QueueMetrics(NoStats(), list, Sink())  # type: ignore[arg-type]
    assert caught.value.code == "queue.metrics.driver"
