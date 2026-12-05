import json
from pathlib import Path
from typing import Any

import pytest
from launchwright.kernel import LaunchwrightError, env_profiles

CASES_FILE = Path(__file__).parents[3] / "fixtures" / "env-profiles.cases.json"
CASES: list[dict[str, Any]] = json.loads(CASES_FILE.read_text(encoding="utf-8"))
BUILDS = [c for c in CASES if "error" not in c]
REFUSALS = [c for c in CASES if "error" in c]


@pytest.mark.parametrize("case", BUILDS, ids=[c["name"] for c in BUILDS])
def test_builds_the_config_of_each_case(case: dict[str, Any]) -> None:
    built = env_profiles(case["env"], case["prefix"], tasks=case["tasks"], refs=case.get("refs"))
    assert built == case["expect"]


@pytest.mark.parametrize("case", REFUSALS, ids=[c["name"] for c in REFUSALS])
def test_refuses_the_env_of_each_case(case: dict[str, Any]) -> None:
    with pytest.raises(LaunchwrightError) as info:
        env_profiles(case["env"], case["prefix"], tasks=case["tasks"], refs=case.get("refs"))
    assert info.value.code == "kernel.env.profiles"
    assert info.value.context == {"key": case["error"]["key"]}
    assert [v for v in case["env"].values() if v and v in info.value.message] == []
