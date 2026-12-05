"""The ``fake`` metrics driver: keeps the series of every flush in memory, for tests."""

from __future__ import annotations

from typing import Any

from launchwright.kernel import LaunchwrightError
from launchwright.observe.services.aggregate import BufferedMetricsDriver, Series
from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel


class FakeMetricsSettings(BaseModel):
    """Config of the ``fake`` metrics driver. It takes the TS key names (``intervalMs``)."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    interval_ms: int = Field(default=0, ge=0)
    """The interval of the flush timer of ``ObserveFlush``. Default 0: no timer."""


class FakeMetricsDriver(BufferedMetricsDriver):
    """Keeps the series of every flush in ``series``. While ``failures`` is above 0, a send
    takes one off and raises ``observe.metrics.send``, as a failed real send does."""

    def __init__(self, cfg: dict[str, Any] | None = None) -> None:
        super().__init__("fake", ["export"])
        self.interval_ms = FakeMetricsSettings.model_validate(cfg or {}).interval_ms
        self.series: list[Series] = []
        self.failures = 0

    async def send(self, series: list[Series]) -> None:
        if self.failures > 0:
            self.failures -= 1
            raise LaunchwrightError("observe.metrics.send", "fake: the send failed")
        self.series.extend(series)
