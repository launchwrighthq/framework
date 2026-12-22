"""The resolver: each value at each level, the limits, and plans that must stay as they are."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

import pytest
from launchwright.gpu.budget.services.limits import Limit, Share
from launchwright.gpu.placement import FleetPlan, parse_plan
from launchwright.gpu.placement.services.cards import offer_shape
from launchwright.gpu.placement.services.resolve import (
    FileLimits,
    Resolved,
    ResolvedValue,
    ServiceSettings,
    ValueLevel,
    ValueSource,
    file_limits,
    resolve,
)
from launchwright.gpu.services.names import NAMED_FIELDS, SHARED_FIELDS
from launchwright.gpu.settings import LimitSettings

from ....support.fleet import plan as old_plan
from ....support.groups import PLAN, groups_plan

#: Two values of each field: the one under test, and the one of the level behind it.
SAMPLES: Mapping[str, tuple[Any, Any]] = {
    "suppliers": (("runpod",), ("vast",)),
    "order": ("price", "listed"),
    "max_price_minor": (41, 42),
    "idle_seconds": (11.0, 12.0),
    "rent_after_seconds": (13.0, 14.0),
    "ready_deadline_seconds": (15.0, 16.0),
    "geolocation": ((), ("DE",)),
    "min_reliability": (0.5, 0.6),
    "min_inet_down_mbps": (17, 18),
    "spot": (True, False),
    "daily": ({"USD": 19}, {"USD": 20}),
    "max_gpus": (3, 4),
    "grace_seconds": (0.0, 21.0),
    "queued": ("fail", "wait"),
}
#: Where the file and the live settings hold a value of the pool ``chat``, near to far.
LEVELS = {"pool": "gpu.pool.chat", "group": "gpu.group.chat", "defaults": "gpu.defaults"}


def run(
    data: Mapping[str, Any] = PLAN,
    live: Mapping[str, Any] | None = None,
    file: FileLimits | None = None,
) -> Resolved:
    return resolve(parse_plan(data), file or FileLimits(), live or {})


def value(resolved: Resolved, key: str) -> ResolvedValue:
    (found,) = [row for row in resolved.values if row.key == key]
    return found


def with_file(data: dict[str, Any], level: str, values: Mapping[str, Any]) -> dict[str, Any]:
    if level == "defaults":
        data["defaults"] = {**data["defaults"], **values}
    else:
        table = data[f"{level}s"]
        table["chat"] = {**table["chat"], **values}
    return data


@pytest.mark.parametrize("source", ["file", "live"])
@pytest.mark.parametrize("level", ["pool", "group", "defaults"])
def test_each_value_comes_from_its_nearest_level_and_names_it(
    level: ValueLevel, source: ValueSource
) -> None:
    order: list[str] = list(LEVELS)
    behind = order[order.index(level) + 1 :]
    for field in SHARED_FIELDS:
        near, far = SAMPLES[field]
        data, live = groups_plan(), {}
        for other in behind:
            with_file(data, other, {field: far})
            live[f"{LEVELS[other]}.{field}"] = far
        if source == "file":
            with_file(data, level, {field: near})
        else:
            with_file(data, level, {field: far})
            live[f"{LEVELS[level]}.{field}"] = near
        for asked in order[: order.index(level) + 1]:
            key = f"{LEVELS[asked]}.{field}"
            assert value(run(data, live), key) == ResolvedValue(
                key, near, level, source, asked == level
            )


@pytest.mark.parametrize("source", ["file", "live"])
@pytest.mark.parametrize("level", ["group", "defaults"])
def test_each_group_limit_comes_from_its_nearest_level(level: str, source: str) -> None:
    for field in ("daily", "max_gpus", "grace_seconds", "queued"):
        near, far = SAMPLES[field]
        data = groups_plan()
        live = {f"gpu.limit.{field}": far}
        if source == "file":
            with_file(data, level, {field: near})
        else:
            live[f"{LEVELS[level]}.{field}"] = near
        found = value(run(data, live), f"gpu.group.chat.{field}")
        assert (found.value, found.level, found.source) == (near, level, source)


@pytest.mark.parametrize("source", ["file", "live"])
def test_only_the_grace_and_the_queued_rule_inherit_from_the_environment(source: str) -> None:
    given = {"daily": {"USD": 9}, "max_gpus": 9, "grace_seconds": 9.0, "queued": "fail"}
    if source == "file":
        found = run(file=FileLimits(**given))  # type: ignore[arg-type]
    else:
        found = run(live={f"gpu.limit.{name}": item for name, item in given.items()})
    assert found.limits.environment == Limit("run", {"USD": 9}, 9)
    assert found.limits.groups["chat"] == Limit()
    assert (found.limits.grace_seconds["chat"], found.limits.queued["chat"]) == (9.0, "fail")
    assert value(found, "gpu.group.chat.grace_seconds").level == "environment"


@pytest.mark.parametrize("source", ["file", "live"])
def test_each_value_that_only_the_pool_sets_applies_to_the_pool(source: str) -> None:
    given = {"mode": "hold", "min": 1, "max": 3, "warm": 2, "batch": 5}
    data, live = groups_plan(), {}
    if source == "file":
        with_file(data, "pool", given)
    else:
        live = {f"gpu.pool.chat.{name}": item for name, item in given.items()}
    found = run(data, live)
    pool = found.plan.pools["chat"]
    assert {name: getattr(pool, name) for name in given} == given
    assert {value(found, f"gpu.pool.chat.{name}").source for name in given} == {source}


@pytest.mark.parametrize("family", ["card", "supplier"])
def test_a_live_limit_of_a_card_or_a_supplier_wins_over_the_file(family: str) -> None:
    table, name = ("cards", "small") if family == "card" else ("suppliers", "vast")
    data = groups_plan(**{table: {name: {"mode": "hold", "daily": {"USD": 5}, "max-gpus": 1}}})
    key = f"gpu.{family}.{name}"
    limits = run(data, {f"{key}.max_gpus": 7}).limits
    found = limits.cards if family == "card" else limits.suppliers
    assert found[name] == Limit("hold", {"USD": 5}, 7)


def test_a_group_that_sets_only_its_cards_runs_with_the_defaults() -> None:
    found = run()
    pool = found.plan.pools["chat"]
    shape = found.plan.shape_of(pool)
    assert (pool.idle_seconds, shape.suppliers) == (300, ("vast", "runpod"))
    assert value(found, "gpu.pool.chat.idle_seconds") == ResolvedValue(
        "gpu.pool.chat.idle_seconds", 300, "defaults", "file", False
    )


def test_the_effective_shape_takes_the_machine_values_of_the_nearest_level() -> None:
    data = with_file(groups_plan(), "group", {"geolocation": ["DE"], "command": "run {pool}"})
    found = run(data, {"gpu.pool.chat.geolocation": [], "gpu.defaults.spot": True})
    shape = found.plan.shape_of(found.plan.pools["chat"])
    assert (shape.geolocation, shape.spot, shape.command) == ((), True, "run chat")


def test_removing_a_live_value_gives_the_value_of_the_level_above_again() -> None:
    key = "gpu.group.chat.idle_seconds"
    assert run(live={key: 5}).plan.pools["chat"].idle_seconds == 5
    assert run(live={}).plan.pools["chat"].idle_seconds == 300


def test_a_value_of_the_shape_wins_over_the_group_and_not_over_the_pool() -> None:
    shape = {"vram-gb": 80, "max-price-minor": 201, "gpus": 2, "min-reliability": 0.9}
    data = groups_plan()
    data["shapes"] = {"s": shape}
    with_file(data, "pool", {"shape": "s"})
    live = {"gpu.group.chat.min_reliability": 0.1, "gpu.group.chat.max_price_minor": 1}
    found = run(data, live)
    assert found.plan.shape_of(found.plan.pools["chat"]).min_reliability == 0.9
    assert found.plan.shape_of(found.plan.pools["chat"]).max_price_minor == 201
    assert value(found, "gpu.pool.chat.max_price_minor").value == 100
    near = run(data, {**live, "gpu.pool.chat.max_price_minor": 50})
    assert near.plan.shape_of(near.plan.pools["chat"]).max_price_minor == 100


def test_a_live_value_of_one_pool_leaves_the_other_pool_on_a_shared_shape() -> None:
    pool = {"shape": "s", "services": ["a"]}
    data = {
        "shapes": {"s": {"vram-gb": 24, "max-price-minor": 90}},
        "pools": {"one": pool, "two": {**pool, "services": ["b"]}},
    }
    plan = run(data, {"gpu.pool.one.spot": True}).plan
    assert plan.shape_of(plan.pools["one"]).spot is True
    assert plan.shape_of(plan.pools["two"]) == parse_plan(data).shapes["s"]


def test_max_wins_over_a_min_above_it() -> None:
    found = run(live={"gpu.pool.chat.min": 3})
    pool = found.plan.pools["chat"]
    assert (pool.min, pool.max) == (2, 2)
    assert found.notes == ("pool chat: min 3 is above max 2; max wins",)


def test_none_removes_the_limit_that_the_defaults_give_to_each_group() -> None:
    data = groups_plan(defaults={"daily": {"USD": 100}, "max-gpus": 1})
    with_file(data, "group", {"daily": "none"})
    groups = run(data, {"gpu.group.chat.max_gpus": "none"}).limits.groups
    assert groups["chat"] == Limit()
    assert groups["video"] == Limit("run", {"USD": 5000}, 4)


def test_a_plan_with_no_limit_gives_no_limit_at_any_level() -> None:
    found = resolve(old_plan(), FileLimits(daily={}), {}).limits
    every = [found.environment, *found.groups.values(), *found.suppliers.values()]
    assert set(map(repr, every)) == {repr(Limit())}


def test_cuts_the_shares_to_a_lower_total_and_says_so() -> None:
    data = groups_plan(groups={"chat": {"share-daily": {"USD": 300}}})
    live = {"gpu.group.video.share_daily": {"USD": 100}}
    found = run(data, live, FileLimits(daily={"USD": 200}))
    assert found.limits.shares == {"chat": Share({"USD": 150}), "video": Share({"USD": 50})}
    assert found.notes == ("shares cut to the total",)


@pytest.mark.parametrize(
    ("key", "bad", "text"),
    [
        ("gpu.group.chat.suppliers", ["nope"], "does not know nope"),
        ("gpu.group.chat.cards", ["nope"], "does not know nope"),
        ("gpu.group.chat.cards", [], "at least 1 item"),
        ("gpu.group.chat.daily", {"USD": -1}, "greater than or equal to 0"),
        ("gpu.group.chat.idle_seconds", "soon", "valid number"),
        ("gpu.pool.chat.batch", 0, "greater than or equal to 1"),
    ],
)
def test_leaves_a_bad_live_value_out_with_a_note(key: str, bad: Any, text: str) -> None:
    found = run(live={key: bad})
    assert found.plan == run().plan
    assert found.limits == run().limits
    (note,) = found.notes
    assert note.startswith(f"{key} is left out: ")
    assert text in note


def test_takes_a_live_supplier_that_only_the_driver_config_names() -> None:
    live = {"gpu.defaults.suppliers": ["fake"]}
    plan = resolve(parse_plan(PLAN), FileLimits(), live, suppliers=["fake"]).plan
    assert plan.shape_of(plan.pools["chat"]).suppliers == ("fake",)


def test_lists_a_live_value_as_unused_when_its_target_left_the_plan() -> None:
    keys = (
        "gpu.card.gone.mode",
        "gpu.group.gone.idle_seconds",
        "gpu.pool.gone.max",
        "gpu.service.gone.copies",
        "gpu.supplier.gone.mode",
    )
    samples = dict(zip(keys, ("stop", 5, 1, 2, "stop"), strict=True))
    found = run(live=samples)
    assert found.unused == keys
    assert found.limits == run().limits


def test_a_live_card_list_of_a_group_can_leave_a_pool_with_no_card() -> None:
    data = groups_plan(pools={"chat": {"cards": ["small"]}})
    found = run(data, {"gpu.group.chat.cards": ["large"]})
    pool = found.plan.pools["chat"]
    assert pool.cards == ()
    assert offer_shape(found.plan, pool, "vast").max_price_minor == 0
    assert "small left out" in found.notes[0]


def test_a_live_card_list_of_a_pool_never_widens_the_list_of_its_group() -> None:
    pools = run(live={"gpu.pool.video-long.cards": ["any"]}).plan.pools
    assert pools["video-long"].cards == ("large",)


def test_a_live_card_price_caps_each_pool_that_can_take_the_card() -> None:
    plan = run(live={"gpu.card.large.max_price_minor": 100}).plan
    assert plan.shape_of(plan.pools["video-long"]).max_price_minor == 200


def test_gives_the_live_settings_of_a_service_by_its_key_name() -> None:
    found = run(live={"gpu.service.text-chat.copies": 2, "gpu.service.text-chat.stall_seconds": 9})
    assert found.services == {"text-chat": ServiceSettings(copies=2, stall_seconds=9)}
    assert value(found, "gpu.service.video-long.copies").value is None


def test_gives_one_row_per_key_and_a_row_for_each_field_of_a_group_and_a_pool() -> None:
    keys = [row.key for row in run().values]
    assert len(keys) == len(set(keys))
    for family, name in (("group", "video"), ("pool", "video-long"), ("card", "small")):
        assert {f"gpu.{family}.{name}.{field}" for field in NAMED_FIELDS[family]} <= set(keys)


def test_reads_the_environment_level_from_the_settings() -> None:
    limit = LimitSettings.model_validate({"mode": "hold", "maxGpus": 2, "warnPercent": 50})
    found = run(file=file_limits(limit, {"USD": 7})).limits
    assert found.environment == Limit("hold", {"USD": 7}, 2)
    assert (found.warn_percent, found.default_grace) == (50, 600.0)


REGIONS = ["US", "CA", "DE", "NL", "PL", "SE", "FI", "NO", "DK", "GB", "IE", "FR"]
LARGE = ["NVIDIA A100 80GB PCIe", "NVIDIA A100-SXM4-80GB", "NVIDIA H100 PCIe", "NVIDIA H200"]
LARGE += ["A100 SXM4", "A100 PCIE", "H100 SXM", "H100 PCIE", "H100 NVL", "H200"]
SMALL = ["NVIDIA GeForce RTX 4090", "NVIDIA RTX A5000", "RTX 4090", "RTX A5000", "L40S", "A40"]


def shape(vram: int, price: int, names: list[str], **more: Any) -> dict[str, Any]:
    return {
        "vram-gb": vram,
        "gpus": 1,
        "gpu-names": names,
        "disk-gb": 150,
        "max-price-minor": price,
        "currency": "USD",
        "suppliers": ["runpod", "vast"],
        "command": "watchdog --config /opt/agent.toml & exec agent --config /opt/agent.toml",
        "min-reliability": 0.98,
        "min-inet-down-mbps": 500,
        "geolocation": REGIONS,
        "min-ram-per-gpu-gb": 72,
        **more,
    }


def many_shapes() -> dict[str, Any]:
    """One shape per pool with repeated values, 8 GPUs, a bench pool, untrusted images and a
    model."""
    price = {"order": "price", "geolocation": [], "cuda-versions": ["12.8", "12.9"]}
    halves = {"base": "0123456789ab", "code": "ba9876543210"}
    rented = {"image": "ghcr.io/example/gpu-rented"}
    return {
        "shapes": {
            "chat": shape(23, 50, SMALL),
            "voice": shape(46, 99, SMALL, suppliers=["runpod", "vast", "runpod-serverless"]),
            "video": shape(80, 200, LARGE, **{"min-driver": "580.00.00"}),
            "xl": shape(80, 2500, LARGE, gpus=8, **price),
            "image": shape(46, 150, [*SMALL, *LARGE], **price),
            "bench-chat": shape(23, 50, SMALL),
        },
        "pools": {
            "chat": {"shape": "chat", "services": ["text.chat"], "batch": 4, "idle-seconds": 7200},
            "voice": {"shape": "voice", "services": ["voice.read", "voice.write"]},
            "video": {"shape": "video", "services": ["video.make", "image.check"], **halves},
            "xl": {"shape": "xl", "services": ["text.large"], "max": 0, "untrusted": rented},
            "image": {
                "shape": "image",
                "suppliers": ["vast"],
                "services": ["image.check", "image.make"],
                "ready-deadline-seconds": 3600,
            },
            "bench-chat": {"shape": "bench-chat", "services": ["text.chat"], "max": 0},
        },
        "models": {"image.make": {"vram-mb": 30000}},
    }


def pass_plan() -> FleetPlan:
    """A plan that a project dumps in full, changes and parses again for each pass."""
    data = parse_plan(many_shapes()).model_dump()
    data["pools"]["chat"].update(min=1, max=2, rent_after_seconds=120.0)
    data["shapes"]["xl"]["max_price_minor"] = 1900
    return parse_plan(data)


@pytest.mark.parametrize("given", [old_plan(), parse_plan(many_shapes()), pass_plan()])
def test_a_plan_with_no_new_table_keeps_its_shapes_and_pools(given: FleetPlan) -> None:
    found = resolve(given, FileLimits(), {})
    assert found.plan == given
    assert (found.notes, found.unused) == ((), ())
    for pool in given.pools.values():
        for supplier in ("vast", "runpod"):
            assert offer_shape(found.plan, pool, supplier) == given.shape_of(pool)
