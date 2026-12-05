import json
from pathlib import Path
from typing import Any

from launchwright.queue import QueueSettings
from pydantic import ValidationError

DRIFT = Path(__file__).parents[5] / "contracts" / "drift" / "queue-config.json"
VECTORS: dict[str, Any] = json.loads(DRIFT.read_text(encoding="utf-8"))


def parsed(value: object) -> object:
    try:
        settings = QueueSettings.model_validate({"effects": {"reconcileSeconds": value}})
    except ValidationError:
        return "refused"
    return settings.effects.reconcile_seconds


def test_reads_each_reconcile_seconds_vector_as_the_ts_config_does() -> None:
    cases = VECTORS["reconcileSeconds"]
    assert [parsed(c["value"]) for c in cases] == [
        "refused" if c.get("refused") else c["parsed"] for c in cases
    ]
