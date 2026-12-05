"""The ICU subset against the fixtures that the TS side (intl-messageformat) also passes."""

import json
from pathlib import Path
from typing import Any

import pytest
from launchwright.i18n import IcuSyntaxError, format_message, format_number, syntax_error
from launchwright.kernel import LaunchwrightError

FIXTURES = Path(__file__).resolve().parents[4] / "fixtures"
CASES: list[dict[str, Any]] = json.loads((FIXTURES / "icu-cases.json").read_text("utf-8"))


@pytest.mark.parametrize("case", CASES, ids=lambda c: f"{c['locale']} {c['message'][:40]}")
def test_shared_case(case: dict[str, Any]) -> None:
    assert format_message(case["locale"], case["message"], case.get("values")) == case["expected"]


def test_syntax_errors_are_named() -> None:
    assert syntax_error("Hello, {name") is not None
    assert syntax_error("{n, plural, one {x}}") is not None
    assert syntax_error("a } b") is not None
    assert syntax_error("Hello, {name}") is None


def test_unsupported_parts_raise_a_named_error() -> None:
    for message in ("{d, date, short}", "{n, number, ::currency/EUR}", "<b>bold</b>"):
        with pytest.raises(IcuSyntaxError) as info:
            format_message("en", message, {"d": 1, "n": 1})
        assert info.value.code == "i18n.icu.unsupported"


def test_missing_and_wrong_values_raise() -> None:
    with pytest.raises(LaunchwrightError) as missing:
        format_message("en", "Hello, {name}", {})
    assert missing.value.code == "i18n.message.format"
    with pytest.raises(LaunchwrightError):
        format_message("en", "{n, number}", {"n": "five"})


def test_numbers_round_half_away_from_zero() -> None:
    assert format_number("en-US", 2.5, "integer") == "3"
    assert format_number("en-US", 0.0005) == "0.001"
    assert format_number("ar-SA", 12) == "١٢"


def test_an_unknown_region_uses_the_base_language() -> None:
    assert format_message("de-XX", "{n, number}", {"n": 1234.5}) == "1.234,5"
