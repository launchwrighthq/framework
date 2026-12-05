"""The config cases of ``fixtures/contract/config.cases.json``, which the TS tests read too."""

import json
from pathlib import Path
from typing import Any

import launchwright.observe
import pytest
from pydantic import ValidationError

CASES_FILE = Path(__file__).parents[3] / "fixtures" / "contract" / "config.cases.json"


def config_cases(kind: str) -> list[Any]:
    """The cases that the test file of ``kind`` runs, as pytest params with the case name as id."""
    cases = json.loads(CASES_FILE.read_text())["cases"]
    return [pytest.param(c, id=c["name"]) for c in cases if c["input"]["kind"] == kind]


def refused_key(driver: str, config: dict[str, Any]) -> str | None:
    """The key of the first field that the config of the driver class ``driver`` refuses."""
    try:
        getattr(launchwright.observe, driver)(config)
    except ValidationError as error:
        return str(error.errors()[0]["loc"][0])
    return None
