"""Settings section ``observe`` of launchwright-observe. It mirrors ``config.mts``."""

from typing import Any, Literal

from launchwright.kernel import SectionModel
from pydantic import ConfigDict, Field
from pydantic.alias_generators import to_camel

type Level = Literal["debug", "info", "warn", "error"]

DRAIN_SECONDS = 5.0
"""The default of ``observe.errors.drainSeconds``."""


class LogBudgetSettings(SectionModel):
    """At most ``per_key`` lines per message in each window of ``window_ms``."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    per_key: int = Field(gt=0)
    window_ms: int = Field(gt=0)


class LogSettings(SectionModel):
    """The log drivers. ``setup`` applies ``level``, ``levels`` (logger name to level) and
    ``budget`` to the stdlib bridge."""

    default: str = "stdout"
    drivers: dict[str, dict[str, Any]] = {}
    level: Level = "info"
    levels: dict[str, Level] = {}
    budget: LogBudgetSettings | None = None


class MetricsSettings(SectionModel):
    """The metrics drivers."""

    default: str = "none"
    drivers: dict[str, dict[str, Any]] = {}


class ErrorSettings(SectionModel):
    """The error trackers. ``drain_seconds`` is the longest wait at stop for the records that
    ``ErrorCapture`` holds."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    default: str = "none"
    drivers: dict[str, dict[str, Any]] = {}
    drain_seconds: float = Field(default=DRAIN_SECONDS, gt=0)


class ObserveSettings(SectionModel):
    """One driver set per kind."""

    ts_keys = frozenset({"maxPendingBatches", "vitals"})

    logs: LogSettings = LogSettings()
    metrics: MetricsSettings = MetricsSettings()
    errors: ErrorSettings = ErrorSettings()
