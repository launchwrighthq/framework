"""The llm settings: the ``limits`` entry agrees with contracts/llm-routing.schema.json, and the
profile settings take the strings that ``env_profiles`` of the kernel gives."""

import json
from pathlib import Path
from typing import Any

import pytest
from launchwright.llm.settings import LlmSettings, ProfileSettings
from pydantic import ValidationError

ROOT = Path(__file__).parents[5]
CONTRACT: dict[str, Any] = json.loads((ROOT / "contracts/llm-routing.schema.json").read_text())


def _limits(entry: dict[str, Any]) -> LlmSettings:
    return LlmSettings.model_validate({"limits": {"classify": entry}})


def test_refuses_a_limits_entry_with_no_limit_as_the_contract_does() -> None:
    assert CONTRACT["$defs"]["limits"]["minProperties"] == 1
    with pytest.raises(ValidationError, match="needs at least one of timeoutMs"):
        _limits({})


def test_accepts_a_limits_entry_with_one_limit() -> None:
    assert _limits({"attempts": 0}).limits["classify"].attempts == 0
    assert _limits({"budgetMs": 5000}).limits["classify"].budget_ms == 5000


def test_accepts_on_invalid_from_the_enum_of_the_contract() -> None:
    allowed = CONTRACT["$defs"]["limits"]["properties"]["onInvalid"]["enum"]
    for value in allowed:
        assert _limits({"onInvalid": value}).limits["classify"].on_invalid == value
    with pytest.raises(ValidationError):
        _limits({"onInvalid": "skip"})


def test_accepts_on_truncated_as_the_one_limit_of_an_entry() -> None:
    allowed = CONTRACT["$defs"]["limits"]["properties"]["onTruncated"]["enum"]
    for value in allowed:
        assert _limits({"onTruncated": value}).limits["classify"].on_truncated == value
    with pytest.raises(ValidationError):
        _limits({"onTruncated": "keep"})


def test_names_on_truncated_when_a_limits_entry_is_empty() -> None:
    with pytest.raises(ValidationError, match="onInvalid, onTruncated"):
        _limits({})


def test_reads_the_effort_of_each_task_and_defaults_to_none() -> None:
    levels = CONTRACT["properties"]["effort"]["additionalProperties"]["enum"]
    entries = {f"task{i}": level for i, level in enumerate(levels)}
    assert LlmSettings.model_validate({"effort": entries}).effort == entries
    assert LlmSettings().effort == {}


def test_refuses_an_effort_level_outside_the_five_and_names_the_task() -> None:
    with pytest.raises(ValidationError) as caught:
        LlmSettings.model_validate({"effort": {"classify": "huge"}})
    assert [e["loc"] for e in caught.value.errors()] == [("effort", "classify")]


def test_refuses_a_limits_entry_with_an_unknown_key() -> None:
    with pytest.raises(ValidationError):
        _limits({"budgetMs": 5000, "deadlineMs": 1})


def test_converts_a_string_of_digits_and_an_exact_true_or_false() -> None:
    p = ProfileSettings.model_validate(
        {
            "driver": "openai",
            "timeoutMs": "1500",
            "maxTokens": "800",
            "maxInflight": "4",
            "bindsSchema": "false",
            "alwaysThinks": "true",
            "noTemperature": "false",
        }
    )
    assert (p.timeout_ms, p.max_tokens, p.max_inflight) == (1500, 800, 4)
    assert (p.binds_schema, p.always_thinks, p.no_temperature) == (False, True, False)


def test_keeps_an_absent_field_absent_and_gives_the_defaults() -> None:
    p = ProfileSettings.model_validate({"driver": "openai"})
    assert p.model_fields_set == {"driver"}
    assert p.timeout_ms == 60_000
    assert (p.max_tokens, p.max_inflight, p.binds_schema) == (None, None, None)


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("timeoutMs", "1.5"),
        ("maxTokens", " 800"),
        ("maxInflight", "0"),
        ("maxInflight", ""),
        ("bindsSchema", "yes"),
        ("alwaysThinks", "True"),
        ("noTemperature", "1"),
    ],
)
def test_refuses_any_other_string(field: str, value: Any) -> None:
    with pytest.raises(ValidationError):
        ProfileSettings.model_validate({"driver": "openai", field: value})


def test_accepts_the_price_rates_that_only_the_ts_side_reads() -> None:
    rate = {
        "driver": "anthropic",
        "model": "claude-opus-5-5",
        "inputPerMTok": 5,
        "outputPerMTok": 25,
        "cacheReadPerMTok": 0.5,
    }
    s = LlmSettings.model_validate({"prices": {"cacheMs": 1000, "rates": [rate]}})
    assert s.prices.cache_ms == 1000
