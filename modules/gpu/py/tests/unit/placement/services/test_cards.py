"""Card types against offers, and the offer filter of a pool at each supplier."""

from __future__ import annotations

import pytest
from launchwright.gpu.fleet import RunpodGpuProvider, VastGpuProvider
from launchwright.gpu.placement import FleetPlan, parse_plan
from launchwright.gpu.placement.services.cards import allows, card_of, offer_shape
from launchwright.gpu.placement.services.resolve import FileLimits, resolve
from launchwright.gpu.testing import SHAPE

from ....support.groups import PLAN, groups_plan, offer
from ....support.routes import Recorded

WIDE = SHAPE.model_copy(update={"gpu_names": (), "max_price_minor": 1000, "vram_gb": 10})


def effective(data: object = PLAN) -> FleetPlan:
    return resolve(parse_plan(dict(data)), FileLimits(), {}).plan  # type: ignore[call-overload]


@pytest.mark.parametrize(
    ("name", "vram", "card"),
    [
        ("RTX 4090", 24, "small"),
        ("RTX 4090", 22.5, "small"),
        ("RTX 4090", 21, "other"),
        ("RTX 4090", None, "small"),
        ("A100 PCIE", 40, "half"),
        ("A100 PCIE", 80, "large"),
        ("A100 PCIE", 60, "other"),
        ("A100 PCIE", None, "other"),
        ("NVIDIA GeForce RTX 4090", 24, "other"),
    ],
)
def test_matches_an_offer_by_its_name_at_the_supplier_and_its_vram(
    name: str, vram: float | None, card: str
) -> None:
    assert card_of(parse_plan(PLAN).cards, "vast", offer("vast", name, 10, vram)) == card


def test_one_entry_matches_the_recorded_offers_of_two_suppliers(recorded: Recorded) -> None:
    recorded("vast.json")
    recorded("runpod.json")
    cards = parse_plan(PLAN).cards
    vast = VastGpuProvider({"apiKey": "vast-test"}).offers(WIDE)
    runpod = RunpodGpuProvider({"apiKey": "runpod-test"}).offers(WIDE)
    assert {o.offer_id: card_of(cards, "vast", o) for o in vast} == {
        "1001": "large",
        "1002": "large",
        "1003": "half",
        "1004": "large",
    }
    found = {o.offer_id: card_of(cards, "runpod", o) for o in runpod}
    assert found["NVIDIA A100 80GB PCIe"] == "large"
    assert found["NVIDIA H100 80GB HBM3"] == "other"


def test_builds_the_filter_of_a_pool_from_its_cards_at_each_supplier() -> None:
    plan = effective()
    pool = plan.pools["chat"]
    vast, runpod = offer_shape(plan, pool, "vast"), offer_shape(plan, pool, "runpod")
    assert vast.gpu_names == ("RTX 4090", "A100 SXM4", "A100 PCIE")
    assert runpod.gpu_names == ("NVIDIA GeForce RTX 4090", "NVIDIA A100 80GB PCIe")
    assert (vast.vram_gb, vast.max_price_minor, vast.gpus) == (21, 160, 1)


def test_multiplies_the_price_of_a_card_by_the_gpus_of_the_pool() -> None:
    plan = effective()
    pool = plan.pools["video-long"]
    assert offer_shape(plan, pool, "vast").max_price_minor == 320
    assert allows(plan, pool, "vast", offer("vast", "A100 SXM4", 320, 80)) == "large"
    assert allows(plan, pool, "vast", offer("vast", "A100 SXM4", 321, 80)) is None


def test_the_lower_of_the_pool_price_and_the_card_price_is_the_cap() -> None:
    low = effective(groups_plan(pools={"chat": {"max-price-minor": 50}}))
    high = effective(groups_plan(pools={"chat": {"max-price-minor": 900}}))
    assert offer_shape(low, low.pools["chat"], "vast").max_price_minor == 50
    assert offer_shape(high, high.pools["chat"], "vast").max_price_minor == 160


def test_a_cheap_card_keeps_its_own_price_beside_a_dearer_one() -> None:
    plan = effective()
    assert allows(plan, plan.pools["chat"], "vast", offer("vast", "RTX 4090", 61, 24)) is None
    assert allows(plan, plan.pools["chat"], "vast", offer("vast", "RTX 4090", 60, 24)) == "small"


@pytest.mark.parametrize("with_shape", [False, True])
def test_refuses_a_card_outside_the_group_with_and_without_a_shape(with_shape: bool) -> None:
    data = groups_plan()
    if with_shape:
        data["shapes"] = {"wide": {"vram-gb": 20, "max-price-minor": 500}}
        data["pools"]["video-long"] = {**data["pools"]["video-long"], "shape": "wide"}
    plan = effective(data)
    pool = plan.pools["video-long"]
    assert allows(plan, pool, "vast", offer("vast", "RTX 4090", 10, 24)) is None
    assert allows(plan, pool, "vast", offer("vast", "UNKNOWN", 10, 80)) is None
    assert allows(plan, pool, "vast", offer("vast", "A100 PCIE", 10, 40)) is None
    assert allows(plan, pool, "vast", offer("vast", "A100 PCIE", 10, 80)) == "large"
    assert offer_shape(plan, pool, "vast").gpu_names == ("A100 SXM4", "A100 PCIE")


def test_the_card_names_of_a_shape_narrow_the_list_of_the_group() -> None:
    data = groups_plan()
    data["shapes"] = {"s": {"vram-gb": 72, "max-price-minor": 500, "gpu-names": ["A100 SXM4"]}}
    data["pools"]["chat"] = {**data["pools"]["chat"], "shape": "s"}
    plan = effective(data)
    pool = plan.pools["chat"]
    assert offer_shape(plan, pool, "vast").gpu_names == ("A100 SXM4",)
    assert allows(plan, pool, "vast", offer("vast", "A100 PCIE", 10, 80)) is None


def test_a_supplier_that_sells_no_card_of_the_pool_gets_a_price_cap_of_zero() -> None:
    plan = effective()
    shape = offer_shape(plan, plan.pools["chat"], "local-docker")
    assert (shape.gpu_names, shape.max_price_minor) == ((), 0)


def test_a_pool_with_no_card_list_takes_any_card_and_keeps_its_shape() -> None:
    shape = {"vram-gb": 20, "max-price-minor": 500}
    plan = parse_plan({"shapes": {"s": shape}, "pools": {"p": {"shape": "s", "services": ["a"]}}})
    pool = plan.pools["p"]
    assert offer_shape(plan, pool, "vast") is plan.shapes["s"]
    assert allows(plan, pool, "vast", offer("vast", "ANY", 400, 24)) == "other"
