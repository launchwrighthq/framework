"""Drift hashes against the fixtures that the TS side also passes."""

import json
from pathlib import Path

from launchwright.i18n import drifted_keys, fnv1a, missing_keys, source_hashes

FIXTURES = Path(__file__).resolve().parents[4] / "fixtures"
CATALOGS = FIXTURES / "locales"


def namespaces(locale: str) -> dict[str, object]:
    return {
        path.stem: json.loads(path.read_text("utf-8"))
        for path in sorted((CATALOGS / locale).glob("*.json"))
    }


def test_fnv1a_matches_the_shared_cases() -> None:
    cases = json.loads((FIXTURES / "hash-cases.json").read_text("utf-8"))
    for text, expected in cases.items():
        assert fnv1a(text) == expected, text


def test_manifest_and_drift_match_the_ts_side() -> None:
    manifest = json.loads((CATALOGS / "i18n.hashes.json").read_text("utf-8"))
    current = source_hashes(namespaces("en-US"))
    assert list(current) == sorted(current)
    assert drifted_keys(manifest, current) == ["common.nav.discover", "common.old"]
    assert missing_keys(namespaces("en-US"), namespaces("ru-RU")) == [
        "account.signOut",
        "account.title",
        "common.nav.discover",
    ]
