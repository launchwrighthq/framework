import json
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from launchwright.kernel import SECRET_WORDS, LaunchwrightError, key_matcher, key_words
from launchwright.kernel.key_words import (
    SECRET_PARAMS,
    RedactLists,
    redact_lists,
    redact_matcher,
    secret_param,
    set_redact_lists,
)

CASES_FILE = Path(__file__).parents[3] / "fixtures" / "secret-keys.cases.json"
CASES: list[dict[str, Any]] = json.loads(CASES_FILE.read_text(encoding="utf-8"))
PARAMS: dict[str, Any] = json.loads(
    CASES_FILE.with_name("secret-params.cases.json").read_text(encoding="utf-8")
)


@pytest.fixture(autouse=True)
def project_lists() -> Iterator[None]:
    yield
    set_redact_lists()


@pytest.mark.parametrize("case", CASES, ids=[c["key"] for c in CASES])
def test_splits_each_key_into_the_words_of_the_case(case: dict[str, Any]) -> None:
    assert key_words(case["key"]) == case["words"]


@pytest.mark.parametrize("case", CASES, ids=[c["key"] for c in CASES])
def test_finds_the_secret_words_of_each_case(case: dict[str, Any]) -> None:
    assert key_matcher(SECRET_WORDS)(case["key"]) is case["secret"]


def test_matches_a_term_of_two_words_in_a_row_only() -> None:
    matches = key_matcher(["card number"])
    assert [matches(k) for k in ("cardNumber", "card_numbers", "number_card", "card")] == [
        True,
        True,
        False,
        False,
    ]


def test_never_matches_a_key_of_the_allow_list_in_any_case() -> None:
    matches = key_matcher(SECRET_WORDS, allow=["sort_key"])
    keys = ("sort_key", "SORT_KEY", "sortKey", "api_key")
    assert [matches(k) for k in keys] == [False, False, True, True]


def test_adds_the_project_words_and_leaves_out_the_project_allow_keys() -> None:
    set_redact_lists(words=["otp", "card number"], allow=["sort_key"])
    matches = redact_matcher(SECRET_WORDS)
    keys = ("otpCode", "cardNumbers", "sort_key", "api_key", "monkey")
    assert [matches(k) for k in keys] == [True, True, False, True, False]


def test_reads_the_lists_that_change_after_the_matcher_was_made() -> None:
    matches = redact_matcher(SECRET_WORDS)
    before = matches("otp")
    set_redact_lists(words=["otp"])
    assert (before, matches("otp")) == (False, True)


def test_joins_the_allow_keys_of_the_caller_with_the_project_allow_keys() -> None:
    set_redact_lists(allow=["sort_key"])
    matches = redact_matcher(SECRET_WORDS, allow=["page_token"])
    keys = ("sort_key", "page_token", "access_token")
    assert [matches(k) for k in keys] == [False, False, True]


def test_keeps_the_lists_until_the_next_call_and_fills_a_missing_list_with_none() -> None:
    set_redact_lists(words=["otp"], allow=["sort_key"])
    first = redact_lists()
    set_redact_lists(words=["pin"])
    assert (first, redact_lists()) == (
        RedactLists(words=("otp",), allow=("sort_key",)),
        RedactLists(words=("pin",), allow=()),
    )


def test_refuses_a_word_without_a_letter_or_a_digit() -> None:
    with pytest.raises(LaunchwrightError) as info:
        set_redact_lists(words=["--"])
    assert info.value.code == "kernel.redact.word"


def test_holds_the_shared_list_of_secret_parameter_names() -> None:
    assert list(SECRET_PARAMS) == PARAMS["names"]


@pytest.mark.parametrize("case", PARAMS["cases"], ids=[c["name"] for c in PARAMS["cases"]])
def test_finds_a_secret_parameter_by_its_whole_name(case: dict[str, Any]) -> None:
    assert secret_param(case["name"]) is case["secret"]
