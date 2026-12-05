"""Aggregation of metric values between two flushes. It mirrors ``services/aggregate.mts``."""

from __future__ import annotations

import asyncio
import json
import math
from abc import abstractmethod
from collections.abc import Iterable
from dataclasses import dataclass, field, replace
from typing import Literal

from launchwright.kernel import BaseDriver, Clock, LaunchwrightError, SystemClock
from launchwright.observe.drivers.metrics.contract import SPEC_VERSION, Tags
from launchwright.observe.services.redact import redact

type MetricType = Literal["counter", "gauge", "histogram"]


@dataclass
class Series:
    """One aggregated series of one flush interval. Times are epoch milliseconds.

    A counter and a gauge use ``value``. A histogram uses ``values``, ``count``, ``sum``, ``min``
    and ``max``.
    """

    type: MetricType
    name: str
    tags: Tags
    start: float
    end: float
    value: float = 0.0
    values: list[float] = field(default_factory=list)
    count: int = 0
    sum: float = 0.0
    min: float = 0.0
    max: float = 0.0


def _check(name: str, value: float) -> None:
    if not isinstance(name, str) or not name or not math.isfinite(value):
        raise LaunchwrightError(
            "observe.metrics.invalid",
            f'metric "{name}" needs a name and a finite value',
            context={"name": name, "value": str(value)},
        )


def js_number(v: float) -> int | float:
    """A number as JavaScript keeps it: an integral float becomes an ``int``.

    ``json.dumps`` then writes ``2``, not ``2.0``, so both sides send the same text.
    """
    return int(v) if float(v).is_integer() else float(v)


def js_round(v: float) -> int:
    """``Math.round`` of JavaScript: a half rounds up, not to the even number."""
    return math.floor(v + 0.5)


class MetricBuffer:
    """Collects values between two flushes, one series per type, name and tags.

    ``clock`` gives the ``start`` and ``end`` of each series. Default: ``SystemClock``.
    """

    def __init__(self, clock: Clock | None = None) -> None:
        self._series: dict[str, Series] = {}
        self._clock: Clock = clock or SystemClock()

    def _now_ms(self) -> float:
        return self._clock.timestamp() * 1000

    def record(self, type_: MetricType, name: str, value: float, tags: Tags | None = None) -> None:
        _check(name, value)
        clean: Tags = {str(k): str(v) for k, v in redact(dict(tags or {})).items()}
        key = json.dumps([type_, name, sorted(clean.items())])
        now = self._now_ms()
        s = self._series.get(key)
        if s is None:
            s = Series(type_, name, clean, now, now)
            if type_ == "histogram":
                s.values, s.count, s.sum, s.min, s.max = [value], 1, value, value, value
            else:
                s.value = value
            self._series[key] = s
        elif type_ == "counter":
            s.value += value
        elif type_ == "gauge":
            s.value = value
        else:
            s.values.append(value)
            s.count += 1
            s.sum += value
            s.min = min(s.min, value)
            s.max = max(s.max, value)

    def drain(self) -> list[Series]:
        """Return the series of this interval and start a new interval."""
        end = self._now_ms()
        out = [replace(s, end=end) for s in self._series.values()]
        self._series = {}
        return out


class BufferedMetricsDriver(BaseDriver):
    """The base of the metrics drivers. A driver implements only ``send``.

    ``interval_ms`` above 0 lets ``ObserveFlush`` flush the driver at that interval. A driver
    sets it from its settings. Default 0: only a ``flush()`` call sends.
    """

    def __init__(self, name: str, capabilities: Iterable[str], clock: Clock | None = None) -> None:
        super().__init__(name, SPEC_VERSION, capabilities)
        self._buffer = MetricBuffer(clock)
        self._lock = asyncio.Lock()
        self.interval_ms = 0

    def counter(self, name: str, value: float = 1, tags: Tags | None = None) -> None:
        self._buffer.record("counter", name, value, tags)

    def gauge(self, name: str, value: float, tags: Tags | None = None) -> None:
        self._buffer.record("gauge", name, value, tags)

    def histogram(self, name: str, value: float, tags: Tags | None = None) -> None:
        self._buffer.record("histogram", name, value, tags)

    async def flush(self) -> None:
        """Send the series of this interval. Sends run one after the other."""
        series = self._buffer.drain()
        async with self._lock:
            if series:
                await self.send(series)

    @abstractmethod
    async def send(self, series: list[Series]) -> None: ...
