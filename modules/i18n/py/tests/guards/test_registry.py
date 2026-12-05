"""The Python registry reads the same rows as the TS ``locales.json``."""

import json
from pathlib import Path

from launchwright.i18n import registry_data

ROOT = Path(__file__).resolve().parents[3]


def test_registry_is_the_ts_file() -> None:
    ts_file = ROOT / "ts" / "src" / "services" / "locales.json"
    raw = json.loads(ts_file.read_text("utf-8"))
    assert [row.tag for row in registry_data().locales] == [row["tag"] for row in raw["locales"]]
    assert len(raw["locales"]) >= 30
