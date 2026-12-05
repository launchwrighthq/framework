"""The ``none`` metrics driver: the default when a project sends no metrics."""

from __future__ import annotations

from typing import Any

from launchwright.observe.services.aggregate import BufferedMetricsDriver, Series


class NoneMetricsDriver(BufferedMetricsDriver):
    """Checks each call and drops the series. It has no config keys."""

    def __init__(self, cfg: dict[str, Any] | None = None) -> None:
        super().__init__("none", [])

    async def send(self, series: list[Series]) -> None:
        return None
