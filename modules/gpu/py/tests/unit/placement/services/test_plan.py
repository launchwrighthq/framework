"""The fleet plan: its tables, its refusals and the merge of the file and the inline plan."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

import pytest
from launchwright.gpu.placement import parse_plan
from launchwright.gpu.placement.services.groups import allowed_cards
from launchwright.gpu.placement.services.plan import merge_plans
from launchwright.kernel import LaunchwrightError

from ....support.fleet import plan
from ....support.groups import PLAN, groups_plan


def test_leaves_the_ready_deadline_of_a_pool_to_the_setting_by_default() -> None:
    assert plan().pools["speech"].ready_deadline_seconds is None


@pytest.mark.parametrize("key", ["readyDeadlineSeconds", "ready_deadline_seconds"])
@pytest.mark.parametrize("seconds", [0, 7200])
def test_reads_the_ready_deadline_of_a_pool(key: str, seconds: int) -> None:
    assert plan(pool={key: seconds}).pools["speech"].ready_deadline_seconds == seconds


def test_refuses_a_negative_ready_deadline() -> None:
    with pytest.raises(LaunchwrightError) as info:
        plan(pool={"readyDeadlineSeconds": -1})
    assert info.value.code == "gpu.plan.invalid"


def test_puts_a_pool_in_its_named_group_and_a_pool_with_no_group_in_default() -> None:
    assert parse_plan(PLAN).pools["video-long"].group == "video"
    assert plan().pools["speech"].group == "default"


@pytest.mark.parametrize("key", ["card-sets", "cardSets", "card_sets"])
def test_reads_the_card_sets_in_each_spelling(key: str) -> None:
    data = groups_plan()
    data[key] = data.pop("card-sets")
    assert parse_plan(data).card_sets == {"any": ("small", "large")}


def test_a_card_set_stands_for_its_cards_in_a_group_and_in_a_pool() -> None:
    full = ["small", "large"]
    by_set = parse_plan(groups_plan(pools={"chat": {"cards": ["any"]}}))
    by_name = parse_plan(
        groups_plan(groups={"chat": {"cards": full}}, pools={"chat": {"cards": full}})
    )
    for given in (by_set, by_name):
        assert allowed_cards(given, given.pools["chat"]) == ("small", "large")


CASES: list[tuple[dict[str, Mapping[str, Any]], str, str]] = [
    ({"groups": {"chat": {"cards": []}}}, "gpu.group.no_cards", "chat"),
    ({"groups": {"live": {"max-gpus": 1}}}, "gpu.group.no_cards", "live"),
    ({"pools": {"chat": {"group": "nope"}}}, "gpu.plan.invalid", "names no group 'nope'"),
    ({"pools": {"video-long": {"cards": ["small"]}}}, "gpu.plan.invalid", "outside group video"),
    ({"pools": {"chat": {"cards": ["nope"]}}}, "gpu.plan.invalid", "names no card 'nope'"),
    ({"pools": {"chat": {"cards": []}}}, "gpu.plan.invalid", "empty card list"),
    ({"card_sets": {"any": ["nope"]}}, "gpu.plan.invalid", "names no card 'nope'"),
    ({"card_sets": {"small": ["large"]}}, "gpu.plan.invalid", "is a card and a card set"),
    ({"cards": {"half": {"vram-gb": 75}}}, "gpu.plan.invalid", "both match 'A100 PCIE' at vast"),
    ({"pools": {"chat": {"group": "default"}}}, "gpu.plan.invalid", "no shape and has no cards"),
    (
        {"pools": {"chat": {"services": ["text.chat", "text-chat"]}}},
        "gpu.plan.invalid",
        "share the settings key text-chat",
    ),
]


@pytest.mark.parametrize(("tables", "code", "text"), CASES)
def test_refuses_a_table_that_does_not_fit_the_plan(
    tables: dict[str, Mapping[str, Any]], code: str, text: str
) -> None:
    with pytest.raises(LaunchwrightError) as info:
        parse_plan(groups_plan(**tables))
    assert info.value.code == code
    assert text in info.value.message


def test_keeps_the_card_name_of_unmatched_machines_free() -> None:
    card = {"vram-gb": 10, "max-price-minor": 1, "names": {"vast": ["X"]}}
    with pytest.raises(LaunchwrightError) as info:
        parse_plan(groups_plan(cards={"other": card}))
    assert info.value.code == "gpu.plan.invalid"


def test_the_jobs_of_a_group_go_to_its_first_pool_and_the_others_skip_a_pool_for_own_jobs() -> None:
    live = {"group": "video", "services": ["text.chat"], "own-jobs-only": True}
    data = groups_plan()
    data["pools"] = {"live": live, **data["pools"]}
    given = parse_plan(data)
    ungrouped, grouped = given.pool_of_service("text.chat"), given.pool_of_service(
        "text.chat", "video"
    )
    assert (ungrouped and ungrouped.name, grouped and grouped.name) == ("chat", "live")
    assert given.pool_of_service("video.long", "chat") is None


def test_asks_for_a_resolved_plan_before_it_names_the_shape_of_a_card_pool() -> None:
    given = parse_plan(PLAN)
    with pytest.raises(LaunchwrightError) as info:
        given.shape_of(given.pools["chat"])
    assert info.value.code == "gpu.plan.unresolved"


def test_an_inline_entry_replaces_that_of_the_file_and_defaults_merge_by_field() -> None:
    inline = {
        "defaults": {"idleSeconds": 60},
        "groups": {"chat": {"cards": ["small"]}},
        "cardSets": {"one": ["large"]},
    }
    merged = merge_plans(parse_plan(PLAN), inline)
    assert merged.defaults.idle_seconds == 60
    assert merged.defaults.suppliers == ("vast", "runpod")
    assert merged.groups["chat"].cards == ("small",)
    assert merged.groups["video"].max_gpus == 4
    assert set(merged.card_sets) == {"any", "one"}


def test_a_merge_keeps_an_unset_value_unset() -> None:
    merged = merge_plans(parse_plan(PLAN), {})
    assert merged == parse_plan(PLAN)
    assert "idle_seconds" not in merged.pools["chat"].model_fields_set


def test_a_full_dump_of_a_plan_reads_as_the_same_plan() -> None:
    given = parse_plan(PLAN)
    assert parse_plan(given.model_dump()) == given


def test_tells_the_suppliers_that_need_a_driver_from_those_that_a_card_only_names() -> None:
    data = groups_plan(defaults={"suppliers": ["vast"]}, suppliers={"fake": {"max-gpus": 1}})
    given = parse_plan(data)
    assert given.used_suppliers() == ("vast",)
    assert given.known_suppliers() == ("fake", "runpod", "vast")
