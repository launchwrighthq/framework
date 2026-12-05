"""Settings section ``observe`` of launchwright-observe. It mirrors ``config.mts``."""

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

type Level = Literal["debug", "info", "warn", "error"]


class LogBudgetSettings(BaseModel):
    """At most ``per_key`` lines per message in each window of ``window_ms``."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    per_key: int = Field(gt=0)
    window_ms: int = Field(gt=0)


class LogSettings(BaseModel):
    """The log drivers. ``setup`` applies ``level``, ``levels`` (logger name to level) and
    ``budget`` to the stdlib bridge."""

    default: str = "stdout"
    drivers: dict[str, dict[str, Any]] = {}
    level: Level = "info"
    levels: dict[str, Level] = {}
    budget: LogBudgetSettings | None = None


class MetricsSettings(BaseModel):
    """The metrics drivers."""

    default: str = "none"
    drivers: dict[str, dict[str, Any]] = {}


class ErrorSettings(BaseModel):
    """The error trackers."""

    default: str = "none"
    drivers: dict[str, dict[str, Any]] = {}


class ObserveSettings(BaseModel):
    """One driver set per kind."""

    logs: LogSettings = LogSettings()
    metrics: MetricsSettings = MetricsSettings()
    errors: ErrorSettings = ErrorSettings()
