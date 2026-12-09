"""The queue gauges of the monitoring catalogue. TS twin: ``services/metrics.mts``.

``queue.depth``, ``queue.oldest.age.seconds`` and ``queue.dead``, each with tag ``queue`` = the
job kind. One process sends them: the holder of leader lock ``queue.metrics``, the TS lock too.
"""

from __future__ import annotations

import logging
from collections.abc import Callable, Iterable
from typing import Protocol, runtime_checkable

from launchwright.kernel import LaunchwrightError

from ..drivers.queue.contract import KindStats, QueueDriver
from ..settings import QueueSettings
from .interval import IntervalRunner

METRICS_LOCK = "queue.metrics"
"""The leader lock and the interval task of the queue gauges."""
QUEUE_GAUGES = {
    "depth": "queue.depth",
    "oldest_age": "queue.oldest.age.seconds",
    "dead": "queue.dead",
}


class GaugeSink(Protocol):
    """What the gauges go to. The ``MetricsDriver`` of ``launchwright.observe`` has this shape."""

    def gauge(self, name: str, value: float, tags: dict[str, str] | None = None) -> None: ...


@runtime_checkable
class StatsDriver(Protocol):
    """A driver with ``stats()``: ``postgres``, ``rabbitmq``, ``bullmq`` and ``fake``."""

    async def stats(self) -> list[KindStats]: ...


class QueueMetrics:
    """Sends the gauges of ``driver`` to ``sink``. ``kinds`` gives the registered kinds: each
    gets a sample, 0 when it has no ready or dead job, so a backlog that clears goes back to 0."""

    def __init__(
        self,
        driver: QueueDriver,
        kinds: Callable[[], Iterable[str]],
        sink: GaugeSink,
        logger: logging.Logger | None = None,
    ) -> None:
        if not isinstance(driver, StatsDriver):
            raise LaunchwrightError(
                "queue.metrics.driver",
                f"queue driver '{driver.name}' has no stats, so it sends no gauges",
                context={"driver": driver.name},
            )
        self._driver = driver
        self._kinds = kinds
        self._sink = sink
        self._log = logger or logging.getLogger("launchwright.queue")

    async def send(self) -> list[KindStats]:
        """Read the stats and set one sample per gauge and kind. Return the stats it sent."""
        by_kind = {kind: KindStats(kind, 0, 0.0, 0) for kind in self._kinds()}
        for s in await self._driver.stats():
            by_kind[s.kind] = s
        stats = [by_kind[kind] for kind in sorted(by_kind)]
        for s in stats:
            tags = {"queue": s.kind}
            self._sink.gauge(QUEUE_GAUGES["depth"], s.depth, tags)
            self._sink.gauge(QUEUE_GAUGES["oldest_age"], round(s.oldest_age_seconds), tags)
            self._sink.gauge(QUEUE_GAUGES["dead"], s.dead, tags)
        self._log.debug("queue.metrics.sent kinds=%d", len(stats))
        return stats


def schedule_metrics(
    runner: IntervalRunner, metrics: QueueMetrics, settings: QueueSettings
) -> bool:
    """Run ``metrics.send`` every ``metrics.intervalMs`` as task ``queue.metrics`` under the
    leader lock of that name, when ``metrics.enabled`` is true. Return True when it was added."""
    if not settings.metrics.enabled:
        return False

    async def send() -> None:
        await metrics.send()

    runner.every(METRICS_LOCK, settings.metrics.interval_ms / 1000, send)
    return True
