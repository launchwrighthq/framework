"""One rent against the card list of the group and against full suppliers."""

from __future__ import annotations

import asyncio
from typing import Any

import pytest
from launchwright.gpu.placement import parse_plan
from launchwright.kernel import LaunchwrightError

from ....support.control import make_node
from ....support.fleet import IMAGE, Clock
from ....support.groups import groups_plan

CHEAP_OTHER = {"priceMinor": 5, "gpuName": "RTX 3090", "vramGb": 80}
LARGE = {"priceMinor": 100, "gpuName": "A100 SXM4", "vramGb": 80}
SHAPE = {"any-80": {"vram-gb": 80, "max-price-minor": 160, "image": IMAGE, "gpus": 2}}


@pytest.mark.parametrize("shape", [{}, {"shape": "any-80"}], ids=["cards", "shape"])
async def test_never_rents_a_cheaper_card_outside_the_list_of_the_group(
    shape: dict[str, Any],
) -> None:
    pool = {"group": "video", "services": ["video.long"], **shape}
    data = groups_plan(shapes=SHAPE)
    data["pools"] = {"video-long": pool}
    n = make_node(Clock(), parse_plan(data), offers={"vast": [CHEAP_OTHER, LARGE]})
    [host] = await n.fleet.rent("video-long")
    assert (host.card, host.group, host.price_minor) == ("large", "video", 100)
    only_other = make_node(
        Clock(), parse_plan(data), offers={"vast": [CHEAP_OTHER], "runpod": [CHEAP_OTHER]}
    )
    with pytest.raises(LaunchwrightError) as info:
        await only_other.fleet.rent("video-long")
    assert info.value.code == "gpu.fleet.no_capacity"
    assert only_other.supplier("vast").creates == 0


async def test_rents_the_next_offer_when_the_cheapest_supplier_is_full() -> None:
    n = make_node(Clock(), parse_plan(groups_plan(suppliers={"vast": {"max-gpus": 1}})))
    first, second = [(await n.fleet.rent("chat"))[0] for _ in range(2)]
    assert [(h.provider, h.price_minor) for h in (first, second)] == [("vast", 40), ("runpod", 50)]


async def test_one_of_two_rents_at_the_same_time_gets_the_last_place() -> None:
    n = make_node(Clock(), parse_plan(groups_plan(groups={"chat": {"max-gpus": 1}})))
    results = await asyncio.gather(
        n.fleet.rent("chat"), n.fleet.rent("chat"), return_exceptions=True
    )
    codes = [r.code for r in results if isinstance(r, LaunchwrightError)]
    assert codes == ["gpu.limit.reached"]
    assert len(await n.hosts()) == 1


async def test_a_failed_create_gives_its_place_back() -> None:
    n = make_node(Clock(), parse_plan(groups_plan(groups={"chat": {"max-gpus": 1}})))
    vast = n.supplier("vast")
    vast.config = vast.config.model_copy(update={"create_error": "gpu.provider.capacity"})
    [host] = await n.fleet.rent("chat")
    assert (host.provider, len(await n.hosts())) == ("runpod", 1)


async def test_refuses_a_rent_whose_first_hour_does_not_fit() -> None:
    n = make_node(Clock(), parse_plan(groups_plan(groups={"chat": {"daily": {"USD": 39}}})))
    with pytest.raises(LaunchwrightError) as info:
        await n.fleet.rent("chat")
    assert info.value.code == "gpu.limit.reached"
    text = "group chat at 0 of 39 USD minor units, no room for 40 USD minor units"
    assert info.value.message.endswith(text)
