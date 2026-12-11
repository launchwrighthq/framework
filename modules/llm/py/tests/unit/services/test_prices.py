"""The cost of a call from a price: the shared price cases of TS and Python, the 1-hour cache write
and the order of the price sources."""

import json
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path
from typing import Any

from launchwright.llm import Usage
from launchwright.llm.services.model_data import model_data
from launchwright.llm.services.prices import Price, cost_of, first_price, static_prices
from launchwright.llm.settings import RateSettings

FIXTURES = Path(__file__).parents[4] / "fixtures"
AT = datetime(2026, 12, 11, tzinfo=UTC)
USAGE_KEYS = {
    "inputTokens": "input_tokens",
    "outputTokens": "output_tokens",
    "cacheReadTokens": "cache_read_tokens",
    "cacheWriteTokens": "cache_write_tokens",
    "cacheWrite1hTokens": "cache_write_1h_tokens",
}


def _rate(**fields: Any) -> RateSettings:
    return RateSettings.model_validate(fields)


async def test_costs_every_shared_price_case_like_the_ts_runtime() -> None:
    cases = json.loads((FIXTURES / "price-cases.json").read_text())["cases"]
    known = static_prices(model_data().rates, "known")
    got: dict[str, Decimal | None] = {}
    want: dict[str, Decimal | None] = {}
    for case in cases:
        usage = Usage(**{USAGE_KEYS[k]: v for k, v in case["usage"].items()})
        price = await known(case["driver"], case["model"], AT)
        got[case["name"]] = cost_of(price, usage)
        want[case["name"]] = None if case["cost"] is None else Decimal(str(case["cost"]))
    assert got == want


def test_bills_a_1_hour_cache_write_at_the_5_minute_rate_without_a_1_hour_rate() -> None:
    price = Price(
        "anthropic", "m", AT, input_usd_per_mtok=Decimal(4), cache_write_usd_per_mtok=Decimal(5)
    )
    usage = Usage(cache_write_tokens=1_000_000, cache_write_1h_tokens=600_000)
    assert cost_of(price, usage) == Decimal(5)


async def test_takes_the_tier_of_a_config_rate_for_a_long_prompt() -> None:
    tier = {"abovePromptTokens": 1000, "inputPerMTok": 3, "outputPerMTok": 30}
    rate = _rate(driver="scripted", model="m", inputPerMTok=1, outputPerMTok=10, tiers=[tier])
    price = await static_prices([rate])("scripted", "m", AT)
    assert price is not None
    assert (price.source, cost_of(price, Usage(input_tokens=1000))) == ("config", Decimal("0.001"))
    assert cost_of(price, Usage(input_tokens=1001)) == Decimal("0.003003")


async def test_gives_the_price_of_the_first_lookup_that_has_one() -> None:
    first = static_prices([_rate(driver="d", model="a", inputPerMTok=1, outputPerMTok=1)], "first")
    second = static_prices(
        [_rate(driver="d", model="*", inputPerMTok=2, outputPerMTok=2)], "second"
    )
    lookup = first_price(None, first, second)
    a = await lookup("d", "a", AT)
    b = await lookup("d", "b", AT)
    assert (a and a.source, b and b.source, await lookup("e", "a", AT)) == ("first", "second", None)
