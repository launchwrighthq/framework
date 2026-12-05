"""The chain syntax, on the shared cases of the TS tests (fixtures/routing-cases.json)."""

import json
import re
from pathlib import Path
from typing import Any

import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.llm import (
    RouteLink,
    Routing,
    TaskLimits,
    check_routing,
    format_chain,
    parse_chain,
    resolve_chain,
)
from launchwright.llm.services.routing import Override

ROOT = Path(__file__).parents[6]
CASES: dict[str, Any] = json.loads((ROOT / "modules/llm/fixtures/routing-cases.json").read_text())
PATTERN = re.compile(
    json.loads((ROOT / "contracts/llm-routing.schema.json").read_text())["$defs"]["chain"][
        "pattern"
    ]
)


def _routing(raw: dict[str, Any]) -> Routing:
    overrides = [
        Override(o["tasks"], o["when"].get("locale"), o["when"].get("tenant"))
        for o in raw.get("overrides", [])
    ]
    return Routing(raw["tasks"], overrides, raw.get("fallback"))


@pytest.mark.parametrize("case", CASES["valid"], ids=[c["chain"] for c in CASES["valid"]])
def test_parses_a_valid_chain(case: dict[str, Any]) -> None:
    links = [
        RouteLink(link["profile"], link["model"], tuple(link["flags"])) for link in case["links"]
    ]
    assert parse_chain(case["chain"]) == links
    assert format_chain(links) == case.get("canonical", case["chain"])
    assert PATTERN.fullmatch(case["chain"])


@pytest.mark.parametrize("case", CASES["invalid"], ids=[c["reason"] for c in CASES["invalid"]])
def test_refuses_an_invalid_chain(case: dict[str, Any]) -> None:
    with pytest.raises(LaunchwrightError) as caught:
        parse_chain(case["chain"])
    assert caught.value.code == "llm.route.invalid"
    assert not PATTERN.fullmatch(case["chain"])


@pytest.mark.parametrize(
    "case", CASES["resolve"]["cases"], ids=lambda c: f"{c['task']}-{c['source']}-{c['chain']}"
)
def test_resolves_the_chain_of_a_task(case: dict[str, Any]) -> None:
    routing = _routing(CASES["resolve"]["routing"])
    _, source, chain = resolve_chain(
        routing, case["task"], request=case.get("request"), **case["context"]
    )
    assert (source, chain) == (case["source"], case["chain"])


def test_an_unrouted_task_raises() -> None:
    with pytest.raises(LaunchwrightError) as caught:
        resolve_chain(Routing({}), "x")
    assert caught.value.code == "llm.task.unrouted"


def test_check_routing_names_a_limits_entry_with_a_bad_task_name() -> None:
    limits = {"Bad-Task": TaskLimits(budget_ms=1000), "classify": TaskLimits(timeout_ms=500)}
    problems = check_routing(Routing({}, limits=limits), [])
    assert [p.key for p in problems] == ["llm.limits.Bad-Task"]


def test_check_routing_names_each_bad_key() -> None:
    problems = check_routing(
        Routing(
            {
                "summarize": "anthropic|nope",
                "Bad-Task": "anthropic",
                "translate": "anthropic::fast",
            },
            fallback="ghost",
        ),
        ["anthropic"],
    )
    assert [p.key for p in problems] == [
        "llm.tasks.summarize",
        "llm.tasks.Bad-Task",
        "llm.tasks.translate",
        "llm.fallback",
    ]
    assert 'names profile "nope"' in problems[0].reason
