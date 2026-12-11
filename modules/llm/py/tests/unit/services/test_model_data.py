"""The model file that TS and Python read, and the profile flags that replace its lists."""

import json
from pathlib import Path

import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.llm.services.model_data import (
    lists_model,
    match_model,
    model_data,
    read_model_data,
    refuses_disabled_thinking,
)
from launchwright.llm.services.types import DriverProfile


def test_reads_the_model_lists_and_the_known_rates_from_one_file() -> None:
    data = model_data()
    assert "claude-opus-5-5" in data.no_disabled_thinking
    assert "claude-sonnet-5-5" in data.no_forced_tool
    assert any(r.model == "claude-haiku-5-5" and r.tiers for r in data.rates)


def test_raises_llm_models_invalid_for_a_file_of_another_shape(tmp_path: Path) -> None:
    file = tmp_path / "models.json"
    file.write_text(json.dumps({"ratesDate": "2026-12-05", "rates": []}))
    with pytest.raises(LaunchwrightError) as caught:
        read_model_data(file)
    assert (caught.value.code, caught.value.context) == ("llm.models.invalid", {"file": str(file)})


def test_matches_the_exact_id_then_the_longest_contained_id_then_the_star() -> None:
    ids = ["*", "claude-opus-5", "claude-opus-5-5"]
    assert match_model(ids, "claude-opus-5", lambda i: i) == "claude-opus-5"
    assert match_model(ids, "us.anthropic.claude-opus-5-5-v1:0", lambda i: i) == "claude-opus-5-5"
    assert match_model(ids, "gpt-9", lambda i: i) == "*"
    assert not lists_model(["claude-opus-5-5"], "claude-opus-4-8")


def test_follows_the_list_of_the_model_file_when_the_profile_sets_no_flag() -> None:
    profile = DriverProfile(name="p")
    assert refuses_disabled_thinking(profile, "anthropic.claude-sonnet-5-5")
    assert not refuses_disabled_thinking(profile, "claude-opus-4-8")


def test_takes_the_profile_flag_no_disabled_thinking_over_the_list() -> None:
    assert refuses_disabled_thinking(
        DriverProfile(name="p", no_disabled_thinking=True), "claude-opus-4-8"
    )
    assert not refuses_disabled_thinking(
        DriverProfile(name="p", no_disabled_thinking=False), "claude-opus-5-5"
    )


def test_refuses_disabled_thinking_on_every_model_of_a_profile_that_always_thinks() -> None:
    profile = DriverProfile(name="p", always_thinks=True, no_disabled_thinking=False)
    assert refuses_disabled_thinking(profile, "claude-opus-4-8")
