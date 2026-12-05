"""The fleet and the machine quarantine: the machine of a host row, the strike at the end of a
host, and the offers that a rent skips."""

from __future__ import annotations

import logging
from datetime import timedelta
from typing import Any, cast

import pytest
from launchwright.gpu import StrikeRecord
from launchwright.gpu.fleet import FakeGpuProvider, Fleet
from launchwright.gpu.placement import SLOW_START, QuarantineRules
from launchwright.gpu.placement.services.suppress import NO_BEAT
from launchwright.kernel import LaunchwrightError

from ....support.fleet import Clock, fleet, plan

CHEAP = {"priceMinor": 90, "machine": "m-1", "owner": "o-1"}
DEAR = {"priceMinor": 150, "machine": "m-2", "owner": "o-2"}
RULES = QuarantineRules()


def named(
    offers: tuple[dict[str, Any], ...] = (CHEAP, DEAR),
    *,
    order: str = "listed",
    rules: QuarantineRules | None = None,
) -> Fleet:
    """A fleet whose ``fake`` supplier offers machines with a name."""
    fleet_plan = plan()
    shapes = {n: s.model_copy(update={"order": order}) for n, s in fleet_plan.shapes.items()}
    return fleet(
        fleet_plan.model_copy(update={"shapes": shapes}),
        Clock(),
        drivers={"fake": {"offers": list(offers)}},
        quarantine=rules,
    )


async def strikes(f: Fleet) -> list[StrikeRecord]:
    return await f.store.strikes(f.clock() - timedelta(seconds=RULES.window_seconds))


async def test_stores_the_machine_and_the_owner_of_the_offer_in_the_host_row() -> None:
    f = named()
    [host] = await f.rent("speech")
    stored = await f.store.get_host(host.id)
    assert stored is not None
    assert (stored.provider_machine, stored.provider_owner) == (CHEAP["machine"], CHEAP["owner"])


async def test_stores_the_machine_of_a_host_whose_create_fails() -> None:
    f = named()
    driver = cast(FakeGpuProvider, f.manager.driver("fake"))

    def refuse(*args: Any, **kwargs: Any) -> Any:
        raise LaunchwrightError("gpu.provider.unreachable", "refused on purpose")

    driver.create = refuse  # type: ignore[method-assign]
    with pytest.raises(LaunchwrightError):
        await f.rent("speech")
    [failed] = await f.store.hosts(live=False)
    assert (failed.provider_machine, failed.provider_owner) == (CHEAP["machine"], CHEAP["owner"])
    assert await strikes(f) == []


@pytest.mark.parametrize(
    ("release_reason", "strike"),
    [(NO_BEAT, "no beat"), (SLOW_START, "slow start")],
)
async def test_gives_the_machine_a_strike_when_its_host_ends_before_it_is_ready(
    release_reason: str, strike: str
) -> None:
    f = named()
    [host] = await f.rent("speech")
    released = await f.release(host.id, release_reason)
    assert released.released_at is not None
    assert await strikes(f) == [
        StrikeRecord(
            id=host.id,
            provider="fake",
            machine=CHEAP["machine"],
            owner=CHEAP["owner"],
            reason=strike,
            at=released.released_at,
        )
    ]


async def test_gives_the_machine_a_strike_when_the_provider_reports_it_dead() -> None:
    f = named()
    [host] = await f.rent("speech")
    cast(FakeGpuProvider, f.manager.driver("fake")).set_state(host.machine_id or "", "dead")
    await f.reap()
    [strike] = await strikes(f)
    found = (strike.id, strike.machine, strike.reason, strike.at)
    assert found == (host.id, CHEAP["machine"], "provider dead", f.clock())


@pytest.mark.parametrize("release_reason", ["released", "fleet down", "budget: over the cap"])
async def test_gives_no_strike_for_a_release_on_purpose(release_reason: str) -> None:
    f = named()
    [host] = await f.rent("speech")
    await f.release(host.id, release_reason)
    assert await strikes(f) == []


async def test_gives_no_strike_for_a_host_that_was_ready() -> None:
    f = named()
    [host] = await f.rent("speech")
    await f.store.update_host(host.id, ready_at=f.clock())
    await f.release(host.id, NO_BEAT)
    assert await strikes(f) == []


async def test_gives_no_strike_for_a_host_that_names_no_machine() -> None:
    f = named(({"priceMinor": 90}, DEAR))
    [host] = await f.rent("speech")
    await f.release(host.id, NO_BEAT)
    assert await strikes(f) == []
    [again] = await f.rent("speech")
    assert (again.price_minor, again.provider_machine) == (90, None)


async def test_leaves_one_strike_after_two_releases_of_one_host() -> None:
    f = named()
    [host] = await f.rent("speech")
    await f.release(host.id, NO_BEAT)
    await f.release(host.id, NO_BEAT)
    assert [s.id for s in await strikes(f)] == [host.id]


async def test_leaves_one_strike_when_two_replicas_end_one_host() -> None:
    f = named()
    [host] = await f.rent("speech")
    first = await f.release(host.id, NO_BEAT)
    # The second replica read the host before the first one released it.
    await f.store.update_host(host.id, state="starting", released_at=None, release_reason=None)
    cast(Clock, f.clock).advance(seconds=5)
    await f.release(host.id, NO_BEAT)
    assert [(s.id, s.at) for s in await strikes(f)] == [(host.id, first.released_at)]


async def test_keeps_the_host_live_when_the_strike_write_fails_and_writes_it_later() -> None:
    f = named()
    [host] = await f.rent("speech")
    add_strike = f.store.add_strike

    async def fail(strike: StrikeRecord) -> None:
        raise ConnectionError("the database is away")

    f.store.add_strike = fail  # type: ignore[method-assign]
    with pytest.raises(LaunchwrightError) as info:
        await f.release(host.id, NO_BEAT)
    assert info.value.code == "gpu.fleet.strike_failed"
    assert info.value.context["host"] == host.id
    assert host.id in str(info.value)
    stored = await f.store.get_host(host.id)
    assert stored is not None
    assert stored.live
    f.store.add_strike = add_strike  # type: ignore[method-assign]
    released = await f.release(host.id, NO_BEAT)
    assert (released.state, released.release_reason) == ("released", NO_BEAT)
    assert [s.id for s in await strikes(f)] == [host.id]


@pytest.mark.parametrize("order", ["listed", "price"])
async def test_rents_the_second_offer_when_the_cheapest_machine_has_a_strike(order: str) -> None:
    f = named(order=order)
    [first] = await f.rent("speech")
    await f.release(first.id, NO_BEAT)
    [second] = await f.rent("speech")
    assert (first.provider_machine, second.provider_machine) == (CHEAP["machine"], DEAR["machine"])
    assert second.price_minor == DEAR["priceMinor"]


@pytest.mark.parametrize("order", ["listed", "price"])
async def test_refuses_the_rent_and_names_each_skipped_offer_when_every_machine_has_a_strike(
    order: str,
) -> None:
    f = named(order=order)
    for _ in (CHEAP, DEAR):
        [host] = await f.rent("speech")
        await f.release(host.id, NO_BEAT)
    with pytest.raises(LaunchwrightError) as info:
        await f.rent("speech")
    assert info.value.code == "gpu.fleet.no_capacity"
    assert info.value.context["tried"] == [
        "fake:fake-offer-0 quarantined",
        "fake:fake-offer-1 quarantined",
    ]
    assert len(await f.store.hosts(live=False)) == 2


async def test_logs_one_warning_with_the_count_of_skipped_offers(
    caplog: pytest.LogCaptureFixture,
) -> None:
    f = named()
    [first] = await f.rent("speech")
    await f.release(first.id, NO_BEAT)
    with caplog.at_level(logging.WARNING, logger="launchwright.gpu.fleet"):
        await f.rent("speech")
    [record] = [r for r in caplog.records if "quarantine" in r.getMessage()]
    assert (record.__dict__["pool"], record.__dict__["skipped"]) == ("speech", 1)


async def test_rents_the_machine_again_when_its_quarantine_ends() -> None:
    f = named()
    clock = cast(Clock, f.clock)
    [first] = await f.rent("speech")
    await f.release(first.id, NO_BEAT)
    clock.advance(seconds=RULES.steps[0] - 1)
    [held] = await f.rent("speech")
    clock.advance(seconds=1)
    [free] = await f.rent("speech")
    assert (held.provider_machine, free.provider_machine) == (DEAR["machine"], CHEAP["machine"])


async def test_writes_the_strike_and_skips_no_offer_without_steps() -> None:
    f = named(rules=QuarantineRules(steps=()))
    [first] = await f.rent("speech")
    await f.release(first.id, NO_BEAT)
    [second] = await f.rent("speech")
    assert [s.id for s in await strikes(f)] == [first.id]
    assert second.provider_machine == CHEAP["machine"]
