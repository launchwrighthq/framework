"""Settings section ``llm`` of launchwright-llm. Keys take snake or camel case.

The section is the same ``llm`` section that the TS side reads.
"""

from __future__ import annotations

import re
from typing import Annotated, Any, Literal

from launchwright.kernel import SectionModel
from pydantic import BeforeValidator, ConfigDict, Field, Strict, model_validator
from pydantic.alias_generators import to_camel

from .drivers.chat.contract import MAX_TOKENS_DEFAULT, Effort

_CONFIG = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")


def _digits(value: Any) -> Any:
    return int(value) if isinstance(value, str) and re.fullmatch(r"[0-9]+", value) else value


def _flag(value: Any) -> Any:
    return {"true": True, "false": False}.get(value, value) if isinstance(value, str) else value


# ``env_profiles`` of the kernel gives every field as a string. Only a string of digits becomes a
# number, and only exactly "true" or "false" becomes a boolean. Any other string fails.
Count = Annotated[int, Strict(), Field(gt=0), BeforeValidator(_digits)]
Flag = Annotated[bool, Strict(), BeforeValidator(_flag)]


class ProfileSettings(SectionModel):
    """One profile: a driver with its endpoint, key reference and limits (see the README)."""

    model_config = _CONFIG

    driver: str = Field(min_length=1)
    base_url: str | None = Field(default=None, min_length=1)
    key_ref: str | None = Field(default=None, min_length=1)
    default_model: str | None = Field(default=None, min_length=1)
    timeout_ms: Count = 60_000
    max_tokens: Count | None = None
    binds_schema: Flag | None = None
    always_thinks: Flag = False
    no_temperature: Flag = False
    no_forced_tool: Flag | None = None
    """True or false replaces the forced tool list of ``fixtures/models.json``."""
    no_disabled_thinking: Flag | None = None
    """True or false replaces the disabled thinking lists of ``fixtures/models.json``."""
    max_inflight: Count | None = None
    provider_options: dict[str, dict[str, Any]] = {}


class WhenSettings(SectionModel):
    model_config = _CONFIG

    locale: str | None = Field(default=None, pattern=r"^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$")
    tenant: str | None = Field(default=None, min_length=1)


class OverrideSettings(SectionModel):
    model_config = _CONFIG

    when: WhenSettings
    tasks: dict[str, str]


class LimitSettings(SectionModel):
    """The limits of one task (``limits`` of contracts/llm-routing.schema.json)."""

    model_config = _CONFIG

    timeout_ms: int | None = Field(default=None, gt=0)
    attempts: int | None = Field(default=None, ge=0)
    budget_ms: int | None = Field(default=None, gt=0)
    on_invalid: Literal["stop", "next"] | None = None
    on_truncated: Literal["fail", "accept"] | None = None

    @model_validator(mode="after")
    def _one_limit(self) -> LimitSettings:
        """``minProperties: 1`` of the contract: an entry with no limit is a mistake."""
        limits = (self.timeout_ms, self.attempts, self.budget_ms)
        if all(v is None for v in (*limits, self.on_invalid, self.on_truncated)):
            raise ValueError(
                "needs at least one of timeoutMs, attempts, budgetMs, onInvalid, onTruncated"
            )
        return self


class RetrySettings(SectionModel):
    model_config = _CONFIG

    attempts: int = Field(default=2, ge=0)
    base_ms: int = Field(default=500, gt=0)
    max_ms: int = Field(default=30_000, gt=0)


class ConcurrencySettings(SectionModel):
    model_config = _CONFIG

    wait_ms: int = Field(default=30_000, gt=0)
    poll_ms: int = Field(default=100, gt=0)


class LedgerSettings(SectionModel):
    model_config = _CONFIG
    ts_keys = frozenset({"countCap"})

    enabled: bool = True
    retention_days: int = Field(default=90, gt=0)
    """The TS job ``llm.ledger.purge`` deletes the rows older than this. Python runs no purge."""


class TokenRateSettings(SectionModel):
    """Token rates in USD per million tokens. An absent cache rate bills at the input rate, and an
    absent ``cache_write_1h_per_m_tok`` at ``cache_write_per_m_tok``."""

    model_config = _CONFIG

    input_per_m_tok: float = Field(ge=0)
    output_per_m_tok: float = Field(ge=0)
    cache_read_per_m_tok: float | None = Field(default=None, ge=0)
    cache_write_per_m_tok: float | None = Field(default=None, ge=0)
    # The alias generator writes "1H"; the TS key is cacheWrite1hPerMTok.
    cache_write_1h_per_m_tok: float | None = Field(default=None, ge=0, alias="cacheWrite1hPerMTok")


class RateTierSettings(TokenRateSettings):
    """The rates of a prompt with more than ``above_prompt_tokens`` tokens."""

    above_prompt_tokens: int = Field(ge=0)


class RateSettings(TokenRateSettings):
    """One rate of ``prices.rates`` or of ``fixtures/models.json``. ``model`` is a model id, a part
    of model ids, or a star for every model of the driver."""

    driver: str = Field(min_length=1)
    model: str = Field(min_length=1)
    tiers: list[RateTierSettings] | None = None


class PricesSettings(SectionModel):
    model_config = _CONFIG
    ts_keys = frozenset({"pageMax"})

    cache_ms: int = Field(default=60_000, ge=0)
    rates: list[RateSettings] = []
    """Token rates for a model without a row in ``llm_prices``. The known rates come after them."""


class PromptsSettings(SectionModel):
    model_config = _CONFIG

    dir: str | None = Field(default=None, min_length=1)
    dirs: dict[str, str] = {}
    overrides: bool = False
    cache_ms: int = Field(default=30_000, ge=0)


class LlmSettings(SectionModel):
    """Section ``llm``: profiles, the routing of contracts/llm-routing.schema.json, retry,
    concurrency, the ledger, prices and prompts. Python also reads ``db.url`` for the ledger."""

    model_config = _CONFIG

    profiles: dict[str, ProfileSettings] = {}
    tasks: dict[str, str] = {}
    overrides: list[OverrideSettings] = []
    fallback: str | None = None
    limits: dict[str, LimitSettings] = {}
    effort: dict[str, Effort] = {}
    """The effort of a task when its request sets none."""
    max_tokens_default: int = Field(default=MAX_TOKENS_DEFAULT, gt=0)
    """The ``max_tokens`` of a call when neither the request nor its profile sets one."""
    retry: RetrySettings = RetrySettings()
    concurrency: ConcurrencySettings = ConcurrencySettings()
    hold: list[str] = []
    """The tasks that raise ``llm.capacity.held`` on a full profile and try no next link."""
    ledger: LedgerSettings = LedgerSettings()
    prices: PricesSettings = PricesSettings()
    prompts: PromptsSettings = PromptsSettings()
