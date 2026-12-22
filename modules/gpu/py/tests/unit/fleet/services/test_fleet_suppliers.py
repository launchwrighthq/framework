"""The supplier order of a rent (price order, pool suppliers) and the image per trust level
(the untrusted variant of a pool)."""

from __future__ import annotations

from typing import Any, cast

import pytest
from launchwright.gpu.fleet import FakeGpuProvider, Fleet, Offer
from launchwright.gpu.fleet.services.offers import PoolOffer, rank_offers
from launchwright.kernel import LaunchwrightError

from ....support.fleet import IMAGE, Clock, fleet, plan

UNTRUSTED_IMAGE = "ghcr.io/example/gpu-bytecode@sha256:" + "c" * 64
UNTRUSTED_BASE = "abcdefabcdef"


def suppliers(
    shape: tuple[str, ...],
    offers: dict[str, list[int]],
    *,
    order: str = "listed",
    pool: dict[str, Any] | None = None,
    policies: dict[str, str] | None = None,
    failing: tuple[str, ...] = (),
) -> Fleet:
    fleet_plan = plan(shape, pool=pool)
    shapes = {n: s.model_copy(update={"order": order}) for n, s in fleet_plan.shapes.items()}
    fleet_plan = fleet_plan.model_copy(update={"shapes": shapes})
    drivers: dict[str, dict[str, Any]] = {
        name: {
            "offers": [{"priceMinor": p} for p in prices],
            "policy": (policies or {}).get(name, "trusted"),
            "offersError": "gpu.provider.unreachable" if name in failing else None,
        }
        for name, prices in offers.items()
    }
    f = fleet(fleet_plan, Clock(), drivers={"fake": {}, **drivers})
    for name in offers:
        f.manager.extend(name, lambda cfg: FakeGpuProvider(cfg))
    return f


def driver(f: Fleet, name: str) -> FakeGpuProvider:
    return cast(FakeGpuProvider, f.manager.driver(name))


async def test_price_order_rents_the_cheapest_offer_across_the_suppliers() -> None:
    f = suppliers(("runpod", "vast"), {"runpod": [150], "vast": [90]}, order="price")
    [host] = await f.rent("speech")
    assert (host.provider, host.price_minor) == ("vast", 90)


async def test_price_order_keeps_the_listed_order_on_a_tie() -> None:
    f = suppliers(("runpod", "vast"), {"runpod": [90], "vast": [90]}, order="price")
    [host] = await f.rent("speech")
    assert host.provider == "runpod"


async def test_listed_order_rents_from_the_first_supplier_with_an_offer() -> None:
    f = suppliers(("runpod", "vast"), {"runpod": [150], "vast": [90]})
    [host] = await f.rent("speech")
    assert (host.provider, host.price_minor) == ("runpod", 150)


async def test_pool_suppliers_replace_the_suppliers_of_the_shape() -> None:
    f = suppliers(("runpod", "vast"), {"runpod": [90], "vast": [150]}, pool={"suppliers": ["vast"]})
    [host] = await f.rent("speech")
    assert host.provider == "vast"


async def test_price_order_skips_a_supplier_whose_offers_call_fails() -> None:
    f = suppliers(
        ("runpod", "vast"), {"runpod": [90], "vast": [150]}, order="price", failing=("runpod",)
    )
    [host] = await f.rent("speech")
    assert host.provider == "vast"


async def test_price_order_names_a_failed_offers_call_in_what_it_tried() -> None:
    f = suppliers(("runpod",), {"runpod": [90]}, order="price", failing=("runpod",))
    with pytest.raises(LaunchwrightError) as info:
        await f.rent("speech")
    assert info.value.context["tried"] == ["runpod:gpu.provider.unreachable"]


def test_price_order_puts_an_offer_in_another_currency_last() -> None:
    shape = plan().shapes["a100"]
    offers = (
        Offer("runpod", "r1", 50, "EUR"),
        Offer("vast", "v1", 200, "USD"),
        Offer("runpod", "r2", 120, "USD"),
    )
    found = [PoolOffer(o.provider, shape, o, "other") for o in offers]
    assert [o.offer.offer_id for o in rank_offers(found, "USD")] == ["r2", "v1", "r1"]


async def test_an_untrusted_supplier_rents_the_untrusted_image_of_the_pool() -> None:
    f = suppliers(
        ("vast", "runpod"),
        {"vast": [90], "runpod": [150]},
        policies={"vast": "untrusted"},
        pool={"untrusted": {"image": UNTRUSTED_IMAGE, "base": UNTRUSTED_BASE}},
    )
    [untrusted] = await f.rent("speech")
    driver(f, "vast").config.offers = []
    [trusted] = await f.rent("speech")
    assert driver(f, "vast").machines[untrusted.machine_id or ""].image == UNTRUSTED_IMAGE
    assert driver(f, "runpod").machines[trusted.machine_id or ""].image == IMAGE
    assert (untrusted.trust, trusted.trust) == ("untrusted", "trusted")


async def test_a_pool_without_an_untrusted_variant_rents_its_image_everywhere() -> None:
    f = suppliers(("vast",), {"vast": [90]}, policies={"vast": "untrusted"})
    [host] = await f.rent("speech")
    assert driver(f, "vast").machines[host.machine_id or ""].image == IMAGE


async def test_reap_lists_the_machines_of_a_pool_supplier_too() -> None:
    f = suppliers(("runpod",), {"runpod": [90], "vast": [90]}, pool={"suppliers": ["vast"]})
    [host] = await f.rent("speech")
    driver(f, "vast").set_state(host.machine_id or "", "dead")
    assert await f.reap() == [host.machine_id]
