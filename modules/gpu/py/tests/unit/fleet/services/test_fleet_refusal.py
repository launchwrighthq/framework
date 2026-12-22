"""A rent after a supplier refused the create: the next supplier, and the error of the rent."""

from __future__ import annotations

from typing import Any, cast

import pytest
from launchwright.gpu.fleet import FakeGpuProvider, Fleet
from launchwright.gpu.services.errors import CAPACITY, REFUSED
from launchwright.kernel import LaunchwrightError

from ....support.fleet import Clock, fleet, plan


def rig(
    refusing: dict[str, int],
    offers: dict[str, list[int]],
    *,
    order: str = "listed",
    code: str = REFUSED,
    uncertain: bool = False,
) -> Fleet:
    """A fleet of the suppliers of ``offers``, in that order. ``refusing`` maps a supplier to the
    status of the error of its creates."""
    fleet_plan = plan(tuple(offers))
    shapes = {n: s.model_copy(update={"order": order}) for n, s in fleet_plan.shapes.items()}
    fleet_plan = fleet_plan.model_copy(update={"shapes": shapes})
    drivers: dict[str, dict[str, Any]] = {
        name: {"offers": [{"priceMinor": p} for p in prices]} for name, prices in offers.items()
    }
    for name, status in refusing.items():
        drivers[name] |= {
            "createError": code,
            "createStatus": status,
            "createUncertain": uncertain,
        }
    f = fleet(fleet_plan, Clock(), drivers={"fake": {}, **drivers})
    for name in offers:
        f.manager.extend(name, lambda cfg: FakeGpuProvider(cfg))
    return f


def driver(f: Fleet, name: str) -> FakeGpuProvider:
    return cast(FakeGpuProvider, f.manager.driver(name))


@pytest.mark.parametrize("status", [400, 404])
async def test_rents_from_the_next_supplier_after_a_refused_create(status: int) -> None:
    f = rig({"runpod": status}, {"runpod": [90], "vast": [150]})
    [host] = await f.rent("speech")
    assert host.provider == "vast"


async def test_asks_a_refusing_supplier_for_one_create_only() -> None:
    f = rig({"runpod": 404}, {"runpod": [90, 100, 110], "vast": [150]})
    await f.rent("speech")
    assert driver(f, "runpod").creates == 1


async def test_price_order_takes_the_next_ranked_offer_of_another_supplier() -> None:
    f = rig({"runpod": 400}, {"runpod": [80, 85], "vast": [90]}, order="price")
    [host] = await f.rent("speech")
    assert (host.provider, host.price_minor) == ("vast", 90)
    assert driver(f, "runpod").creates == 1


async def test_raises_the_last_refusal_when_every_supplier_refuses() -> None:
    f = rig({"runpod": 400, "vast": 404}, {"runpod": [90], "vast": [150]})
    with pytest.raises(LaunchwrightError) as info:
        await f.rent("speech")
    assert info.value.code == REFUSED
    assert info.value.context["status"] == 404
    assert info.value.context["pool"] == "speech"
    assert info.value.context["tried"] == [
        "runpod:fake-offer-0 refused 400",
        "vast:fake-offer-0 refused 404",
    ]


async def test_raises_the_refusal_when_the_other_supplier_has_no_offer() -> None:
    f = rig({"runpod": 400}, {"runpod": [90], "vast": []})
    with pytest.raises(LaunchwrightError) as info:
        await f.rent("speech")
    assert info.value.code == REFUSED
    assert info.value.context["tried"] == ["runpod:fake-offer-0 refused 400", "vast:no offer"]


async def test_leaves_one_failed_host_row_for_each_refused_create() -> None:
    f = rig({"runpod": 400, "vast": 404}, {"runpod": [90], "vast": [150]})
    with pytest.raises(LaunchwrightError):
        await f.rent("speech")
    rows = await f.store.hosts(live=False)
    assert sorted((h.provider, h.release_reason) for h in rows) == [
        ("runpod", f"create failed: {REFUSED}"),
        ("vast", f"create failed: {REFUSED}"),
    ]


@pytest.mark.parametrize("status", [401, 403, 429, 500])
async def test_ends_the_rent_at_a_refusal_with_another_status(status: int) -> None:
    f = rig({"runpod": status}, {"runpod": [90], "vast": [150]})
    with pytest.raises(LaunchwrightError) as info:
        await f.rent("speech")
    assert info.value.code == REFUSED
    assert "tried" not in info.value.context
    assert driver(f, "vast").creates == 0


async def test_ends_the_rent_at_an_uncertain_refusal() -> None:
    f = rig({"runpod": 400}, {"runpod": [90], "vast": [150]}, uncertain=True)
    with pytest.raises(LaunchwrightError):
        await f.rent("speech")
    assert driver(f, "vast").creates == 0


async def test_a_capacity_refusal_still_tries_the_next_offer_of_the_supplier() -> None:
    f = rig({"runpod": 400}, {"runpod": [90, 100]}, code=CAPACITY)
    with pytest.raises(LaunchwrightError) as info:
        await f.rent("speech")
    assert info.value.code == "gpu.fleet.no_capacity"
    assert driver(f, "runpod").creates == 2


async def lost_create(code: str = "gpu.provider.timeout") -> Fleet:
    """A fleet whose one rent got no answer from the supplier."""
    f = rig({"vast": 504}, {"vast": [90]}, code=code, uncertain=True)
    with pytest.raises(LaunchwrightError):
        await f.rent("speech")
    return f


async def test_an_uncertain_create_keeps_its_place_and_money_under_the_limits() -> None:
    f = await lost_create()
    [host] = await f.store.hosts()
    assert (host.state, host.machine_id) == ("requested", None)
    usage = await f.usage()
    assert usage.environment.gpus == 1
    assert usage.environment.reserved == {"USD": 90}


async def test_the_reaper_destroys_the_machine_of_an_uncertain_create() -> None:
    f = await lost_create()
    [host] = await f.store.hosts()
    machine = driver(f, "vast").place(host.label)
    assert await f.reap() == [machine]
    assert await f.store.hosts() == []
    assert machine in driver(f, "vast").destroyed


async def test_an_uncertain_create_with_no_machine_ends_after_the_orphan_grace_at_no_cost() -> None:
    f = await lost_create()
    clock = cast(Clock, f.clock)
    assert await f.reap() == []
    assert len(await f.store.hosts()) == 1
    clock.advance(seconds=f.settings.orphan_grace_seconds)
    assert await f.reap() == []
    assert await f.store.hosts() == []
    assert (await f.usage()).environment.spent.get("USD", 0) == 0


async def test_a_release_destroys_the_machine_of_an_uncertain_create() -> None:
    f = await lost_create()
    [host] = await f.store.hosts()
    machine = driver(f, "vast").place(host.label)
    assert (await f.release(host.id)).state == "released"
    assert driver(f, "vast").destroyed == [machine]
