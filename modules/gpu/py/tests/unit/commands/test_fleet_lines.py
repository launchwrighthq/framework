"""The text of the state commands, on the state that the console reads too."""

from __future__ import annotations

import json
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest
from launchwright.gpu.commands.fleet_lines import (
    config_lines,
    group_lines,
    limit_lines,
    pool_lines,
    value_text,
    view_lines,
)
from launchwright.gpu.placement.services.operator_values import OperatorView
from launchwright.kernel import LaunchwrightError

FIXTURE = Path(__file__).parents[4] / "fixtures" / "state" / "state.json"


def state() -> dict[str, Any]:
    data: dict[str, Any] = json.loads(FIXTURE.read_text(encoding="utf-8"))
    return data


def limit(data: dict[str, Any], level: str, name: str) -> dict[str, Any]:
    [found] = [r for r in data["limits"] if (r["level"], r["name"]) == (level, name)]
    row: dict[str, Any] = found
    return row


def test_a_group_line_holds_the_spend_the_share_the_gpus_the_cards_and_the_state() -> None:
    data = state()
    lines = {line.split()[0]: line for line in group_lines(OperatorView(data, True))}
    row = limit(data, "group", "chat")
    spent, daily = row["spent"]["USD"], row["daily"]["USD"]
    share, kept = row["share"], row["kept"]
    assert f"spent USD {spent} of {daily}" in lines["chat"]
    assert f"share USD {share['daily']['USD']} ({kept['daily']['USD']} kept)" in lines["chat"]
    assert f"{share['gpus']} GPUs ({kept['gpus']} kept)" in lines["chat"]
    assert f"{row['gpus']} of {row['maxGpus']} GPUs" in lines["chat"]
    assert lines["chat"].endswith("  run")
    assert lines["livestream"].endswith(f"stopped: {limit(data, 'group', 'livestream')['text']}")
    assert lines["training"].endswith("hold: group training")


def test_an_environment_on_hold_holds_each_group() -> None:
    data = state()
    limit(data, "environment", "production")["mode"] = "hold"
    lines = {line.split()[0]: line for line in group_lines(OperatorView(data, True))}
    assert lines["chat"].endswith("hold: environment production")


def test_a_limit_with_no_value_and_no_stop_has_no_line() -> None:
    data = state()
    row = limit(data, "group", "chat")
    row.update(daily=None, maxGpus=None, mode="run", reached=None)
    lines = limit_lines(data)
    assert not [line for line in lines if line.startswith("limit group chat")]
    assert [line for line in lines if line.startswith("limit group video")]


def test_names_the_reason_of_each_pool_that_waits() -> None:
    data = state()
    pool = data["pools"][0]
    text = "card rtx-4090 at 6 of 6 GPUs"
    for other in data["pools"]:
        other["reason"] = None
    pool.update(reason="limit", text=text, since="2026-12-22T18:00:00Z")
    assert pool_lines(data) == [
        f"pool {pool['name']} waits: limit, {text}, since 2026-12-22T18:00:00Z"
    ]


def test_config_prints_each_unused_setting() -> None:
    data = {**state(), "unused": ["gpu.group.gone.daily"]}
    lines = config_lines(OperatorView(data, True))
    assert "unused: gpu.group.gone.daily names nothing of the plan" in lines


def test_config_refuses_a_group_that_the_plan_does_not_hold() -> None:
    with pytest.raises(LaunchwrightError) as refused:
        config_lines(OperatorView(state(), True), "nope")
    assert refused.value.code == "gpu.group.unknown"


def test_says_since_when_the_control_process_does_not_report() -> None:
    data = {**state(), "notes": ["share without a total"]}
    at = datetime(2026, 12, 22, 18, 48, tzinfo=UTC)
    [note, age, change] = view_lines(OperatorView(data, False, at, ("gpu.limit.mode removed",)))
    assert note == "note: share without a total"
    assert age.startswith("the control process has not reported since 2026-12-22T18:48:00Z:")
    assert change == "the next pass uses gpu.limit.mode removed"
    assert "has not reported yet" in view_lines(OperatorView(data, False))[1]


@pytest.mark.parametrize(
    ("key", "value", "text"),
    [
        ("gpu.group.a.daily", "none", "no limit"),
        ("gpu.group.a.max_gpus", None, "no limit"),
        ("gpu.group.a.max_gpus", 0, "0"),
        ("gpu.group.a.daily", {"USD": 5, "EUR": 6}, "EUR 6, USD 5"),
        ("gpu.group.a.mode", None, "-"),
        ("gpu.group.a.spot", False, "false"),
        ("gpu.group.a.geolocation", [], "empty list"),
        ("gpu.group.a.cards", ["one", "two"], "one, two"),
        ("gpu.group.a.idle_seconds", 300.0, "300"),
        ("gpu.group.a.min_reliability", 0.95, "0.95"),
    ],
)
def test_writes_each_kind_of_value(key: str, value: object, text: str) -> None:
    assert value_text(key, value) == text
