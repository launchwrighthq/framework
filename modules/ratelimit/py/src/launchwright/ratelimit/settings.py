"""Settings section ``ratelimit`` of launchwright-ratelimit. Keys take snake or camel case."""

from __future__ import annotations

import re
from typing import Annotated, Literal, Self

from launchwright.kernel import LaunchwrightError, SectionModel
from pydantic import ConfigDict, Field, field_validator, model_validator
from pydantic.alias_generators import to_camel

UNITS = {
    "ms": 1,
    "s": 1_000,
    "sec": 1_000,
    "second": 1_000,
    "m": 60_000,
    "min": 60_000,
    "minute": 60_000,
    "h": 3_600_000,
    "hour": 3_600_000,
    "d": 86_400_000,
    "day": 86_400_000,
}
WINDOW = re.compile(r"^\s*([1-9][0-9]*)\s*([a-z]+)\s*$")
RATE = re.compile(r"^\s*([1-9][0-9]*)\s*/\s*([1-9][0-9]*)?\s*([a-z]+)\s*$")
NAME = re.compile(r"^[a-z0-9][a-z0-9._-]*$")


def parse_window(value: str | int) -> int:
    """A window such as ``1m``, ``15m`` or ``500ms``, or a number of milliseconds."""
    if isinstance(value, int) and value > 0:
        return value
    if isinstance(value, str):
        m = WINDOW.match(value)
        if m and m.group(2) in UNITS:
            return int(m.group(1)) * UNITS[m.group(2)]
    raise LaunchwrightError(
        "ratelimit.window.invalid",
        f'"{value}" is not a window. Use a count and a unit, for example 1m or 15m.',
        context={"value": str(value)},
    )


def default_on_store_error(name: str) -> Literal["allow", "deny"]:
    """``deny`` for the sign-in policies of ``auth``, else ``allow``."""
    return "deny" if name.startswith("auth.") else "allow"


class PolicySettings(SectionModel):
    """One policy. A text such as ``5/min`` is a fixed window keyed by ``ip``."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")

    limit: int = Field(gt=0)
    window: str | int
    algorithm: Literal["fixed-window", "sliding-window", "token-bucket"] = "fixed-window"
    burst: int | None = Field(default=None, gt=0)
    by: list[str] = Field(default_factory=lambda: ["ip"], min_length=1)
    on_store_error: Literal["allow", "deny"] | None = None
    store: str | None = None
    on_missing: Literal["throw", "skip"] = "throw"
    hash: bool = False
    anchor: Literal["clock", "first-hit"] = "clock"
    dynamic: dict[str, object] | None = None
    """Read by the TS limiter only. Python counts with the static ``limit`` and ``window``."""

    @field_validator("window")
    @classmethod
    def _window(cls, value: str | int) -> str | int:
        try:
            parse_window(value)
        except LaunchwrightError as error:
            raise ValueError(str(error)) from error
        return value

    @model_validator(mode="after")
    def _burst(self) -> Self:
        if self.burst is not None and self.algorithm != "token-bucket":
            raise ValueError("burst needs algorithm token-bucket")
        if self.anchor == "first-hit":
            raise ValueError(
                "anchor first-hit runs in the TS limiter only; the Python limiter refuses it"
            )
        return self

    @property
    def window_ms(self) -> int:
        return parse_window(self.window)


def parse_policy(value: object) -> object:
    """Turn a rate text such as ``5/min`` into a policy mapping."""
    if not isinstance(value, str):
        return value
    m = RATE.match(value)
    unit = UNITS.get(m.group(3)) if m else None
    if m is None or unit is None or m.group(3) == "ms":
        raise ValueError(f'"{value}" is not a rate. Use <count>/<unit>, for example 60/min')
    return {"limit": int(m.group(1)), "window": int(m.group(2) or 1) * unit, "by": ["ip"]}


class ConfigLimit(SectionModel):
    """A limit in dynamic config. A ``{name}`` part of the key comes from the item ``vars``."""

    model_config = ConfigDict(extra="forbid")

    config: str = Field(min_length=1)


class QuotaSettings(SectionModel):
    """One quota: ``limit`` per local day of a subject, under an optional ``parent``.

    The ``ratelimit.sweep`` job expires a hold after ``hold_seconds``.
    """

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")

    window: Literal["day"]
    limit: Annotated[int, Field(ge=0)] | ConfigLimit
    parent: str | None = None
    hold_seconds: int = Field(default=3_600, gt=0)


def _check_quotas(quotas: dict[str, QuotaSettings]) -> None:
    for name, quota in quotas.items():
        if not NAME.match(name):
            raise ValueError(
                f'quota name "{name}" must be lower case letters, digits, dots and dashes'
            )
        seen = {name}
        parent = quota.parent
        while parent is not None:
            if parent not in quotas:
                raise ValueError(f'quota "{name}" names parent "{parent}", which is not a quota')
            if parent in seen:
                raise ValueError(f'the parents of quota "{name}" form a cycle')
            seen.add(parent)
            parent = quotas[parent].parent


class SweepSettings(SectionModel):
    """The ``ratelimit.sweep`` job. ``quota_days``: the days a past window and its holds stay."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")

    enabled: bool = True
    cron: str = Field(default="*/10 * * * *", min_length=1)
    batch: int = Field(default=1_000, gt=0)
    quota_days: int = Field(default=30, gt=0)


class RatelimitSettings(SectionModel):
    """``store`` names the default store: ``database`` when the ``db`` provider is bound, else
    ``memory`` (``store_default``). A deployed env refuses ``memory``. ``policies.<name>`` holds the
    named policies."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    store: str | None = Field(default=None, min_length=1)
    drivers: dict[str, dict[str, object]] = {}
    policies: dict[str, PolicySettings] = {}
    quotas: dict[str, QuotaSettings] = {}
    log_interval_ms: int = Field(default=60_000, gt=0)
    sweep: SweepSettings = Field(default_factory=SweepSettings)

    @model_validator(mode="after")
    def _quotas(self) -> Self:
        _check_quotas(self.quotas)
        return self

    @field_validator("policies", mode="before")
    @classmethod
    def _policies(cls, value: object) -> object:
        if not isinstance(value, dict):
            return value
        for name in value:
            if not isinstance(name, str) or not NAME.match(name):
                raise ValueError(
                    f'policy name "{name}" must be lower case letters, digits, dots and dashes'
                )
        return {name: parse_policy(p) for name, p in value.items()}


def store_default(rl: RatelimitSettings, *, has_db: bool) -> str:
    """``ratelimit.store``, else ``database`` when ``db`` is bound, else ``memory``."""
    return rl.store or ("database" if has_db else "memory")
