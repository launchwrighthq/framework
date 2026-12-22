"""The fleet state: the shape of the fixture, the rows of each table, and what a reader takes."""

from __future__ import annotations

import json
from datetime import timedelta
from pathlib import Path
from typing import Any

import pytest
from launchwright.gpu.placement.services.resolve import FileLimits, ServiceSettings
from launchwright.gpu.services.fleet_state import (
    STALE_PASSES,
    PoolReport,
    StateView,
    iso,
    read_view,
    waits_for_image,
)
from launchwright.gpu.services.store import FleetStateRow

from ...support.state import ENVIRONMENT, INTERVAL, NOW, OWNED, make_host, make_resolved, make_state

FIXTURE = Path(__file__).parents[4] / "fixtures" / "state" / "state.json"
#: Objects whose keys are data: a currency or the name of a card set.
KEYED = ("daily", "spent", "cardSets")


def paths(value: Any, at: str = "") -> dict[str, set[str]]:
    """Each path of ``value`` with its JSON types. The items of a list share one path, and a
    setting value has any type."""
    if at == ".values[].value":
        return {at: {"any"}}
    children: list[tuple[str, Any]] = []
    if isinstance(value, dict):
        keyed = at.rsplit(".", 1)[-1] in KEYED
        children = [(f"{at}.*" if keyed else f"{at}.{key}", item) for key, item in value.items()]
        name = "object"
    elif isinstance(value, list):
        children, name = [(f"{at}[]", item) for item in value], "array"
    else:
        number = isinstance(value, int | float) and not isinstance(value, bool)
        name = "number" if number else type(value).__name__
    found = {at: {name}}
    for path, item in children:
        for key, types in paths(item, path).items():
            found.setdefault(key, set()).update(types)
    return found


def rows(state: dict[str, Any], table: str, name: str) -> dict[str, Any]:
    [row] = [row for row in state[table] if row["name"] == name]
    return dict(row)


def limit_row(state: dict[str, Any], level: str, name: str) -> dict[str, Any]:
    [row] = [r for r in state["limits"] if (r["level"], r["name"]) == (level, name)]
    return dict(row)


def values(state: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {row["key"]: row for row in state["values"]}


def view_of(state: dict[str, Any]) -> StateView:
    return read_view(FleetStateRow(ENVIRONMENT, NOW, None, state))


def test_holds_each_field_of_the_fixture_with_its_json_type() -> None:
    fixture = paths(json.loads(FIXTURE.read_text()))
    resolved = make_resolved(
        {"gpu.group.chat.share_daily": {"USD": 100}, "gpu.group.music.max_gpus": 1},
        FileLimits(daily={"USD": 12000}, max_gpus=12),
    )
    state = make_state(resolved, [make_host("a")], notes=("one note",))
    built = paths(json.loads(json.dumps(state)))
    assert built.keys() == fixture.keys()
    empty = {"NoneType"}
    differ = {
        path: (types, fixture[path])
        for path, types in built.items()
        if types - empty and fixture[path] - empty and types - empty != fixture[path] - empty
    }
    assert differ == {}


def test_names_the_level_and_the_source_of_each_value_of_a_group_with_only_cards() -> None:
    state = make_state(
        make_resolved({"gpu.defaults.max_gpus": 3}, groups={"music": {"cards": ["small"]}})
    )
    found = values(state)
    picked = {
        name: tuple(
            found[f"gpu.group.music.{name}"][k] for k in ("value", "level", "source", "own")
        )
        for name in ("cards", "idle_seconds", "max_gpus", "grace_seconds")
    }
    assert picked == {
        "cards": (["small"], "group", "file", True),
        "idle_seconds": (300, "defaults", "file", False),
        "max_gpus": (3, "defaults", "live", False),
        "grace_seconds": (600.0, "built in", "built in", False),
    }
    assert rows(state, "groups", "music")["graceSeconds"] == 600.0


def test_lists_a_setting_of_a_group_that_left_the_plan_as_unused() -> None:
    state = make_state(make_resolved({"gpu.group.music.daily": {"USD": 5}}))
    assert state["unused"] == ["gpu.group.music.daily"]
    assert "gpu.group.music.daily" not in values(state)


def test_shows_the_use_of_each_limit_and_the_one_that_is_reached() -> None:
    resolved = make_resolved({"gpu.group.chat.daily": {"USD": 60}, "gpu.group.video.mode": "stop"})
    state = make_state(resolved, [make_host("a"), make_host("own", provider=OWNED)])
    chat = limit_row(state, "group", "chat")
    assert (chat["spent"], chat["gpus"], chat["reached"]) == ({"USD": 60}, 1, "daily")
    assert chat["text"] == "group chat at 60 of 60 USD minor units"
    video = limit_row(state, "group", "video")
    assert (video["reached"], video["text"]) == ("mode", "group video is on stop")
    assert limit_row(state, "environment", ENVIRONMENT)["reached"] is None


def test_shows_the_share_of_a_group_and_the_part_that_it_did_not_use() -> None:
    resolved = make_resolved(
        {"gpu.group.chat.share_daily": {"USD": 100}, "gpu.group.chat.share_gpus": 2},
        FileLimits(daily={"USD": 150}, max_gpus=8),
    )
    state = make_state(resolved, [make_host("a")])
    chat = limit_row(state, "group", "chat")
    assert chat["share"] == {"daily": {"USD": 100}, "gpus": 2}
    assert chat["kept"] == {"daily": {"USD": 40}, "gpus": 1}
    assert limit_row(state, "environment", ENVIRONMENT)["kept"] == chat["kept"]


def test_marks_a_group_that_used_up_what_the_other_shares_leave() -> None:
    resolved = make_resolved(
        {"gpu.group.video.share_daily": {"USD": 100}}, FileLimits(daily={"USD": 160})
    )
    chat = limit_row(make_state(resolved, [make_host("a")]), "group", "chat")
    assert chat["reached"] == "share"
    assert chat["text"] == "group chat has 0 USD minor units left, the rest is kept for video (100)"


def test_shows_what_the_pass_did_for_a_pool() -> None:
    since = NOW - timedelta(minutes=4)
    report = PoolReport(
        want=1, cut="group chat", reason="no_offer", text="no offer", since=since, error="503"
    )
    state = make_state(make_resolved(), [make_host("a")], pools={"chat": report})
    row = rows(state, "pools", "chat")
    shown = ("hosts", "want", "cut", "reason", "text", "since", "error")
    assert {key: row[key] for key in shown} == {
        "hosts": 1,
        "want": 1,
        "cut": "group chat",
        "reason": "no_offer",
        "text": "no offer",
        "since": iso(since),
        "error": "503",
    }


@pytest.mark.parametrize(
    ("changes", "shown"),
    [
        ({"state": "requested"}, "requested"),
        ({}, "ready"),
        ({"service_states": [{"name": "text.chat", "state": "starting"}]}, "starting"),
        ({"service_states": [{"name": "text.chat", "state": "ready"}], "ready_at": NOW}, "ready"),
        ({"drain": True}, "draining"),
    ],
)
def test_shows_the_state_of_a_host(changes: dict[str, Any], shown: str) -> None:
    state = make_state(make_resolved(), [make_host("a", **changes)])
    assert [host["state"] for host in state["hosts"]] == [shown]


def test_shows_the_spend_of_a_host_since_midnight_and_none_of_an_owned_one() -> None:
    hosts = [
        make_host("rented", created_at=NOW - timedelta(days=1)),
        make_host("own", provider=OWNED),
        make_host("gone", state="released", released_at=NOW),
    ]
    state = make_state(make_resolved(), hosts)
    assert [(h["id"], h["spentMinor"]) for h in state["hosts"]] == [
        ("rented", 60 * NOW.hour),
        ("own", 0),
    ]


def test_counts_the_waiting_jobs_of_the_groups_that_the_pass_names() -> None:
    groups = make_state(make_resolved(), waiting={"chat": 3})["groups"]
    assert [(g["name"], g.get("waiting")) for g in groups] == [("chat", 3), ("video", None)]


@pytest.mark.parametrize(
    ("changes", "waits"),
    [
        ({"agent": None}, True),
        ({"agent": "0.0.0"}, False),
        ({"agent": None, "registered_at": None}, False),
        ({"agent": None, "services": ("video.long",)}, False),
    ],
)
def test_a_host_with_an_old_agent_waits_for_an_image_when_its_service_has_a_setting(
    changes: dict[str, Any], waits: bool
) -> None:
    resolved = make_resolved({"gpu.service.text-chat.copies": 2})
    assert waits_for_image(make_host("a", **changes), resolved) is waits


def test_a_view_reads_only_the_live_settings_of_a_service() -> None:
    view = view_of(make_state(make_resolved({"gpu.service.text-chat.copies": 2})))
    assert view.service_settings("text.chat") == ServiceSettings(copies=2)
    assert view.service_settings("video.long") == ServiceSettings()


def test_a_card_limit_blocks_a_group_only_when_no_card_is_left() -> None:
    small = {"gpu.card.small.mode": "stop"}
    one = view_of(make_state(make_resolved(small)))
    both = view_of(make_state(make_resolved({**small, "gpu.card.large.mode": "stop"})))
    assert one.group_blocked("chat") is None
    assert both.group_blocked("chat") == "card small is on stop"


@pytest.mark.parametrize("live", [{"mode": "hold"}, {"max_gpus": 0}])
def test_a_limit_that_only_stops_rents_blocks_no_group(live: dict[str, Any]) -> None:
    settings = {f"gpu.group.chat.{name}": value for name, value in live.items()}
    assert view_of(make_state(make_resolved(settings))).group_blocked("chat") is None


@pytest.mark.parametrize(
    ("changes", "serves"),
    [({}, True), ({"stop_at": NOW}, False), ({"drain": True}, False), ({"group": "video"}, False)],
)
def test_a_host_serves_its_own_group_while_it_takes_calls(
    changes: dict[str, Any], serves: bool
) -> None:
    view = view_of(make_state(make_resolved(), [make_host("a", **changes)]))
    assert view.serves("text.chat", "chat") is serves


def test_a_state_is_stale_after_three_passes() -> None:
    view = view_of(make_state(make_resolved()))
    last = NOW + timedelta(seconds=STALE_PASSES * INTERVAL)
    assert not view.stale(last)
    assert view.stale(last + timedelta(seconds=1))


def test_no_row_and_a_row_of_another_version_give_an_empty_view() -> None:
    other = FleetStateRow(ENVIRONMENT, NOW, None, {**make_state(make_resolved()), "version": 2})
    assert read_view(None) == read_view(other) == StateView()
    assert read_view(other).stale(NOW)
