"""The ``otlp`` metrics driver. It mirrors ``drivers/metrics/otlp.mts``."""

from __future__ import annotations

import json
from typing import Any, ClassVar

from launchwright.kernel import SectionModel
from launchwright.observe.drivers.metrics.contract import Tags
from launchwright.observe.services.aggregate import (
    BufferedMetricsDriver,
    Series,
    js_number,
    js_round,
)
from launchwright.observe.services.http import Transport, post, urllib_transport
from launchwright.observe.services.package import PACKAGE_VERSION
from pydantic import AnyUrl, ConfigDict, Field
from pydantic.alias_generators import to_camel

OTEL_DEFAULT_BOUNDS: list[float] = [
    0, 5, 10, 25, 50, 75, 100, 250, 500, 750, 1000, 2500, 5000, 7500, 10000,
]  # fmt: skip
"""The default explicit bucket bounds of the OpenTelemetry SDKs."""

DELTA = 1
"""OTLP AggregationTemporality DELTA: each flush sends the values since the previous flush."""

SCOPE = {"name": "@launchwrighthq/observe", "version": PACKAGE_VERSION}


class OtlpSettings(SectionModel):
    """Config of the ``otlp`` driver. It takes the TS key names (``serviceName``)."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")
    ts_keys: ClassVar[frozenset[str]] = frozenset({"timeoutMs"})

    endpoint: AnyUrl
    """The OTLP/HTTP base URL, for example ``http://otel-collector:4318``."""
    service_name: str = Field(default="app", min_length=1)
    """The ``service.name`` resource attribute."""
    headers: dict[str, str] = Field(default_factory=dict)
    """Extra request headers, for example an API key of a hosted collector. Never logged."""
    buckets: list[float] = Field(default_factory=lambda: list(OTEL_DEFAULT_BOUNDS))
    """Histogram bucket bounds, in ascending order."""
    interval_ms: int = Field(default=60_000, ge=0)
    """The interval of the flush timer of ``ObserveFlush``. 0 turns the timer off."""


def _nanos(ms: float) -> str:
    return str(js_round(ms) * 1_000_000)


def _attributes(tags: Tags) -> list[dict[str, Any]]:
    return [{"key": k, "value": {"stringValue": v}} for k, v in tags.items()]


def bucket_counts(values: list[float], bounds: list[float]) -> list[str]:
    """The count per bucket: a value goes in the first bucket whose bound is not below it."""
    counts = [0] * (len(bounds) + 1)
    for v in values:
        i = next((n for n, b in enumerate(bounds) if v <= b), len(bounds))
        counts[i] += 1
    return [str(c) for c in counts]


class OtlpMetricsDriver(BufferedMetricsDriver):
    """Sends metrics with OTLP/HTTP in the JSON encoding (``POST <endpoint>/v1/metrics``).

    A counter is a monotonic delta sum, a gauge a gauge, a histogram an explicit-bucket delta
    histogram. ``/v1/metrics`` is added to the endpoint unless it ends with it.
    """

    def __init__(self, cfg: dict[str, Any], *, transport: Transport | None = None) -> None:
        super().__init__("otlp", ["export"])
        self.settings = OtlpSettings.model_validate(cfg)
        self.interval_ms = self.settings.interval_ms
        self._transport = transport or urllib_transport()

    def body(self, series: list[Series]) -> dict[str, Any]:
        """The ``ExportMetricsServiceRequest`` of the series, in the TS key order."""
        groups: dict[tuple[str, str], list[Series]] = {}
        for s in series:
            groups.setdefault((s.type, s.name), []).append(s)
        bounds = [js_number(b) for b in self.settings.buckets]
        metrics: list[dict[str, Any]] = []
        for (type_, name), group in groups.items():
            points: list[dict[str, Any]]
            if type_ == "counter":
                points = [
                    {
                        "attributes": _attributes(s.tags),
                        "startTimeUnixNano": _nanos(s.start),
                        "timeUnixNano": _nanos(s.end),
                        "asDouble": js_number(s.value),
                    }
                    for s in group
                ]
                sum_ = {"aggregationTemporality": DELTA, "isMonotonic": True, "dataPoints": points}
                metrics.append({"name": name, "sum": sum_})
            elif type_ == "gauge":
                points = [
                    {
                        "attributes": _attributes(s.tags),
                        "timeUnixNano": _nanos(s.end),
                        "asDouble": js_number(s.value),
                    }
                    for s in group
                ]
                metrics.append({"name": name, "gauge": {"dataPoints": points}})
            else:
                points = [
                    {
                        "attributes": _attributes(s.tags),
                        "startTimeUnixNano": _nanos(s.start),
                        "timeUnixNano": _nanos(s.end),
                        "count": str(s.count),
                        "sum": js_number(s.sum),
                        "min": js_number(s.min),
                        "max": js_number(s.max),
                        "bucketCounts": bucket_counts(s.values, self.settings.buckets),
                        "explicitBounds": bounds,
                    }
                    for s in group
                ]
                histogram = {"aggregationTemporality": DELTA, "dataPoints": points}
                metrics.append({"name": name, "histogram": histogram})
        resource = {"attributes": _attributes({"service.name": self.settings.service_name})}
        scope = {"scope": SCOPE, "metrics": metrics}
        return {"resourceMetrics": [{"resource": resource, "scopeMetrics": [scope]}]}

    def url(self) -> str:
        """The export URL: the endpoint with ``/v1/metrics``."""
        base = str(self.settings.endpoint).rstrip("/")
        return base if base.endswith("/v1/metrics") else f"{base}/v1/metrics"

    async def send(self, series: list[Series]) -> None:
        headers = {**self.settings.headers, "content-type": "application/json"}
        text = json.dumps(self.body(series), separators=(",", ":"), ensure_ascii=False)
        await post(
            self._transport, "observe.metrics.send", "otlp", self.url(), headers, text.encode()
        )
