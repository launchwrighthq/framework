"""The metrics driver interface. It mirrors ``drivers/metrics/contract.mts``."""

from __future__ import annotations

from typing import Protocol, runtime_checkable

SPEC_VERSION = "1"
"""The version of the metrics driver interface. A breaking change bumps it."""

CAPABILITIES = ("export",)
"""``export``: flush() sends the series somewhere. The ``none`` driver lacks it."""

type Tags = dict[str, str]


@runtime_checkable
class MetricsDriver(Protocol):
    """A metrics sink. The calls only record. ``flush()`` aggregates per name and tags, then sends.

    A counter sends the sum, a gauge the last value, a histogram count, sum, min and max. An empty
    name or a value that is not a finite number raises ``LaunchwrightError``
    ``observe.metrics.invalid``. A failed send raises ``observe.metrics.send``.
    """

    name: str
    spec_version: str
    capabilities: frozenset[str]

    def supports(self, cap: str) -> bool: ...

    def counter(self, name: str, value: float = 1, tags: Tags | None = None) -> None: ...

    def gauge(self, name: str, value: float, tags: Tags | None = None) -> None: ...

    def histogram(self, name: str, value: float, tags: Tags | None = None) -> None: ...

    async def flush(self) -> None: ...
