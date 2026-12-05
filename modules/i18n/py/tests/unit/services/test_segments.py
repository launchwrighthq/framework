"""The segment rule and the resolver against the fixtures that the TS side also passes."""

import json
from pathlib import Path
from typing import Any

import pytest
from launchwright.i18n import LocaleResolver, SegmentRule, parse_accept_language
from launchwright.kernel import LaunchwrightError

FIXTURES = Path(__file__).resolve().parents[4] / "fixtures"
CASES: dict[str, Any] = json.loads((FIXTURES / "segment-cases.json").read_text("utf-8"))
SETS: dict[str, dict[str, Any]] = CASES["sets"]


def resolver(name: str) -> LocaleResolver:
    s = SETS[name]
    return LocaleResolver(s["locales"], default_locale=s["defaultLocale"], legacy=s["legacy"])


@pytest.mark.parametrize("name", sorted(SETS))
def test_segments_and_inputs(name: str) -> None:
    s = SETS[name]
    rule = SegmentRule(s["locales"], s["legacy"])
    assert dict(rule.all()) == s["segments"]
    for raw, expected in s["fromSegment"].items():
        assert rule.from_segment(raw) == expected, raw
    for locale in s["locales"]:
        assert rule.from_segment(rule.segment(locale)) == locale


@pytest.mark.parametrize("name", sorted(SETS))
def test_match(name: str) -> None:
    r = resolver(name)
    for tag, expected in SETS[name]["match"].items():
        assert r.match(tag) == expected, tag


@pytest.mark.parametrize("case", CASES["resolve"], ids=lambda c: f"{c['set']} {c['path']}")
def test_resolve(case: dict[str, Any]) -> None:
    got = resolver(case["set"]).resolve(
        case["path"], cookie=case.get("cookie"), accept_language=case.get("acceptLanguage")
    )
    assert got == case["expected"]


def test_accept_language_order() -> None:
    assert parse_accept_language("de;q=0.5, fr, en;q=0.5, *;q=0.1, ru;q=0") == ["fr", "de", "en"]
    assert parse_accept_language("xx," * 5000 + "de") == ["xx"] * 32


def test_bad_config_names_the_key() -> None:
    with pytest.raises(LaunchwrightError) as empty:
        SegmentRule([])
    assert empty.value.context["key"] == "i18n.locales"
    with pytest.raises(LaunchwrightError) as legacy:
        SegmentRule(["zh-CN", "zh-TW"], {"zh": "zh-HK"})
    assert legacy.value.context["key"] == "i18n.legacy.zh"
    with pytest.raises(LaunchwrightError) as shadowed:
        SegmentRule(["ru-RU", "de-DE"], {"ru": "de-DE"})
    assert shadowed.value.code == "i18n.legacy.shadowed"
    with pytest.raises(LaunchwrightError) as default:
        LocaleResolver(["en"], default_locale="de")
    assert default.value.context["key"] == "i18n.defaultLocale"
