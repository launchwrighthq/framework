"""The ``datadog`` metrics driver. It mirrors ``drivers/metrics/datadog.mts``."""

from __future__ import annotations

import json
import math
from typing import Any, ClassVar

from launchwright.kernel import SectionModel
from launchwright.observe.drivers.metrics.contract import Tags
from launchwright.observe.services.aggregate import BufferedMetricsDriver, Series
from launchwright.observe.services.datadog import DatadogSite
from launchwright.observe.services.http import Transport, post, urllib_transport
from pydantic import ConfigDict, Field
from pydantic.alias_generators import to_camel

COUNT, RATE, GAUGE = 1, 2, 3
"""The metric intake types of the Datadog API v2."""


class DatadogMetricsSettings(SectionModel):
    """Config of the ``datadog`` metrics driver. It takes the TS key names (``apiKey``)."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")
    ts_keys: ClassVar[frozenset[str]] = frozenset({"timeoutMs"})

    api_key: str = Field(min_length=1)
    """The Datadog API key. It goes in the ``DD-API-KEY`` header and never into a log."""
    site: DatadogSite = "datadoghq.com"
    tags: list[str] = Field(default_factory=list)
    hostname: str | None = Field(default=None, min_length=1)
    interval_ms: int = Field(default=60_000, ge=0)
    """The ``interval`` of a count series, and the interval of the flush timer of
    ``ObserveFlush``. 0 turns the timer off."""


class DatadogMetricsDriver(BufferedMetricsDriver):
    """Sends metrics to the Datadog metrics API v2 (``POST https://api.<site>/api/v2/series``).

    A counter is a ``count``, a gauge a ``gauge``. A histogram becomes ``<name>.count`` and
    ``<name>.sum`` as ``count``, ``<name>.min`` and ``<name>.max`` as ``gauge``.
    """

    def __init__(self, cfg: dict[str, Any], *, transport: Transport | None = None) -> None:
        super().__init__("datadog", ["export"])
        self.settings = DatadogMetricsSettings.model_validate(cfg)
        self.interval_ms = self.settings.interval_ms
        self._transport = transport or urllib_transport()

    def _one(self, metric: str, type_: int, value: float, tags: Tags, end: float) -> dict[str, Any]:
        s = self.settings
        out: dict[str, Any] = {
            "metric": metric,
            "type": type_,
            "points": [{"timestamp": math.floor(end / 1000), "value": value}],
            "tags": [f"{k}:{v}" for k, v in tags.items()] + s.tags,
        }
        if type_ == COUNT and s.interval_ms > 0:
            out["interval"] = max(1, round(s.interval_ms / 1000))
        if s.hostname:
            out["resources"] = [{"name": s.hostname, "type": "host"}]
        return out

    async def send(self, series: list[Series]) -> None:
        body: list[dict[str, Any]] = []
        for s in series:
            if s.type == "counter":
                body.append(self._one(s.name, COUNT, s.value, s.tags, s.end))
            elif s.type == "gauge":
                body.append(self._one(s.name, GAUGE, s.value, s.tags, s.end))
            else:
                body += [
                    self._one(f"{s.name}.count", COUNT, s.count, s.tags, s.end),
                    self._one(f"{s.name}.sum", COUNT, s.sum, s.tags, s.end),
                    self._one(f"{s.name}.min", GAUGE, s.min, s.tags, s.end),
                    self._one(f"{s.name}.max", GAUGE, s.max, s.tags, s.end),
                ]
        headers = {"content-type": "application/json", "DD-API-KEY": self.settings.api_key}
        await post(
            self._transport,
            "observe.metrics.send",
            "datadog",
            f"https://api.{self.settings.site}/api/v2/series",
            headers,
            json.dumps({"series": body}).encode(),
        )
