"""The ``log`` metrics driver. It mirrors ``drivers/metrics/log.mts``."""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime
from typing import Any

from launchwright.kernel import SectionModel
from launchwright.observe.drivers.log.contract import LogDriver, LogRecord
from launchwright.observe.services.aggregate import BufferedMetricsDriver, Series, js_number
from pydantic import ConfigDict, Field
from pydantic.alias_generators import to_camel


class LogMetricsSettings(SectionModel):
    """Config of the ``log`` metrics driver. It takes the TS key names (``intervalMs``)."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")

    driver: str | None = Field(default=None, min_length=1)
    """The log driver to write to. The default is the default log driver."""
    interval_ms: int = Field(default=60_000, ge=0)
    """The interval of the flush timer of ``ObserveFlush``. 0 turns the timer off."""


def metric_fields(s: Series) -> dict[str, Any]:
    """The ``metric`` field of one series, with the TS keys."""
    if s.type == "histogram":
        return {
            "type": s.type,
            "name": s.name,
            "tags": s.tags,
            "count": s.count,
            "sum": js_number(s.sum),
            "min": js_number(s.min),
            "max": js_number(s.max),
        }
    return {"type": s.type, "name": s.name, "tags": s.tags, "value": js_number(s.value)}


class LogMetricsDriver(BufferedMetricsDriver):
    """Writes each series as one ``info`` line ``metric`` through a log driver.

    The ``metric`` field holds ``type``, ``name``, ``tags`` and the value (``value``, or
    ``count``, ``sum``, ``min`` and ``max``). ``LogDriver.write()`` is not async, so the writes
    and the log flush run in a worker thread.
    """

    def __init__(self, cfg: dict[str, Any], log: LogDriver) -> None:
        super().__init__("log", ["export"])
        self.settings = LogMetricsSettings.model_validate(cfg)
        self.interval_ms = self.settings.interval_ms
        self._log = log

    def _write(self, series: list[Series]) -> None:
        for s in series:
            time = datetime.fromtimestamp(s.end / 1000, UTC)
            fields = {"metric": metric_fields(s)}
            self._log.write(LogRecord(level="info", msg="metric", time=time, fields=fields))
        self._log.flush()

    async def send(self, series: list[Series]) -> None:
        await asyncio.to_thread(self._write, series)
