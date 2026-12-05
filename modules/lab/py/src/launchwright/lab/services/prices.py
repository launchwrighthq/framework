"""Where a call runs and what it costs. A local call costs 0. A paid call without a price has an
unknown cost, never 0."""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from decimal import Decimal
from urllib.parse import urlparse

from launchwright.llm import Price, Profile, Usage, cost_of

type PriceLookup = Callable[[str, str, datetime], Awaitable[Price | None]]

#: Drivers that run in this process or answer from memory.
LOCAL_DRIVERS = frozenset({"fake", "llama-cpp"})
LOOPBACK_HOSTS = frozenset({"localhost", "127.0.0.1", "::1"})
_EPOCH = datetime(1970, 1, 1, tzinfo=UTC)


def is_local(profile: Profile) -> bool:
    """True for a local driver, and for an OpenAI-compatible server on this machine."""
    if profile.driver in LOCAL_DRIVERS:
        return True
    host = urlparse(profile.base_url).hostname if profile.base_url else None
    return profile.driver == "openai-compatible" and host in LOOPBACK_HOSTS


def fixed_price(driver: str, model: str, in_per_1m: float, out_per_1m: float) -> Price:
    """The ``price`` of a variant in ``variants.json`` as a row of the llm price table."""
    return Price(
        driver,
        model,
        _EPOCH,
        input_usd_per_mtok=Decimal(str(in_per_1m)),
        output_usd_per_mtok=Decimal(str(out_per_1m)),
        source="variants.json",
    )


def call_usd(price: Price | None, usage: Usage, *, local: bool) -> float | None:
    """The USD of one call. None for a paid call whose price or token count is unknown."""
    if local:
        return 0.0
    if price is None or (usage.input_tokens is None and usage.output_tokens is None):
        return None
    return float(cost_of(price, usage) or Decimal(0))
