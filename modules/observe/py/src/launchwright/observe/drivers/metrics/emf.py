"""The ``emf`` metrics driver. It mirrors ``drivers/metrics/emf.mts``."""

from __future__ import annotations

import json
import sys
from collections.abc import Callable
from typing import Any

from launchwright.kernel import SectionModel
from launchwright.observe.services.aggregate import (
    BufferedMetricsDriver,
    Series,
    js_number,
    js_round,
)
from pydantic import ConfigDict, Field
from pydantic.alias_generators import to_camel

MAX_VALUES = 100
"""CloudWatch takes at most 100 values in one metric array."""


class EmfSettings(SectionModel):
    """Config of the ``emf`` driver. It takes the TS key names (``intervalMs``)."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")

    namespace: str = Field(default="app", min_length=1)
    """The CloudWatch namespace of every metric."""
    interval_ms: int = Field(default=60_000, ge=0)
    """The interval of the flush timer of ``ObserveFlush``. 0 turns the timer off."""


def _stdout(line: str) -> None:
    sys.stdout.write(f"{line}\n")
    sys.stdout.flush()


class EmfMetricsDriver(BufferedMetricsDriver):
    """Writes each series as one CloudWatch embedded metric format (EMF) line to stdout.

    The tag names are the dimensions. A counter has unit ``Count`` and its sum. A gauge has unit
    ``None`` and its last value. A histogram has unit ``None`` and an array of its values, in lines
    of at most 100 values. The CloudWatch agent or Lambda turns the lines into metrics.
    """

    def __init__(
        self, cfg: dict[str, Any] | None = None, *, write: Callable[[str], None] | None = None
    ) -> None:
        super().__init__("emf", ["export"])
        self.settings = EmfSettings.model_validate(cfg or {})
        self.interval_ms = self.settings.interval_ms
        self._out = write or _stdout

    def lines(self, series: list[Series]) -> list[str]:
        """The EMF lines of the series, with the same text as the TS side."""
        out: list[str] = []
        for s in series:
            unit = "Count" if s.type == "counter" else "None"
            values: list[Any] = (
                [
                    [js_number(v) for v in s.values[i : i + MAX_VALUES]]
                    for i in range(0, len(s.values), MAX_VALUES)
                ]
                if s.type == "histogram"
                else [js_number(s.value)]
            )
            for value in values:
                directive = {
                    "Namespace": self.settings.namespace,
                    "Dimensions": [list(s.tags)],
                    "Metrics": [{"Name": s.name, "Unit": unit}],
                }
                doc: dict[str, Any] = {
                    "_aws": {"Timestamp": js_round(s.end), "CloudWatchMetrics": [directive]},
                    **s.tags,
                    s.name: value,
                }
                out.append(json.dumps(doc, separators=(",", ":"), ensure_ascii=False))
        return out

    async def send(self, series: list[Series]) -> None:
        for line in self.lines(series):
            self._out(line)
