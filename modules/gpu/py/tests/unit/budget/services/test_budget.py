"""The daily budget rules for owned, unpriced and silent hosts."""

from __future__ import annotations

from datetime import timedelta

import pytest
from launchwright.gpu.budget import Budget, Limit, LimitSet
from launchwright.gpu.cost import CostMeter
from launchwright.gpu.services.store import HostRecord, MemoryFleetStore
from launchwright.kernel import LaunchwrightError

from ....support.fleet import Clock

CAP = {"USD": 1_000}


def host(
    n: int,
    clock: Clock,
    *,
    price: int,
    provider: str = "vast",
    registered: bool = True,
) -> HostRecord:
    start = clock.now - timedelta(hours=2)
    return HostRecord(
        id=f"h{n}",
        label=f"lw-speech-{n}",
        pool="speech",
        shape="a100",
        provider=provider,
        trust="untrusted",
        price_minor=price,
        currency="USD",
        token_digest="d",
        services=("speech.transcribe",),
        created_at=start,
        state="running",
        registered_at=start if registered else None,
    )


async def budget(clock: Clock, *hosts: HostRecord) -> Budget:
    store = MemoryFleetStore()
    for h in hosts:
        await store.add_host(h)
    return Budget(CostMeter(store, clock), CAP, clock, owned=("local-docker",))


async def test_bills_an_unpriced_host_at_the_highest_known_price() -> None:
    clock = Clock()
    b = await budget(clock, host(1, clock, price=100), host(2, clock, price=0))
    state = await b.check()
    assert state.spent == {"USD": 2 * 100 * 2}
    assert (state.guessed, state.blind, state.stopped) == (1, 0, False)


async def test_stops_at_once_for_an_unpriced_host_with_no_known_price() -> None:
    clock = Clock()
    b = await budget(clock, host(1, clock, price=0))
    state = await b.check()
    assert (state.blind, state.over) == (1, ("USD",))
    assert "no known price" in state.line()


async def test_counts_a_silent_host_from_its_rent_time() -> None:
    clock = Clock()
    b = await budget(clock, host(1, clock, price=300, registered=False))
    state = await b.check()
    assert state.spent == {"USD": 300 * 2}
    assert state.silent == 1
    assert "never registered" in state.line()


async def test_costs_nothing_for_a_host_of_an_owned_provider() -> None:
    clock = Clock()
    b = await budget(clock, host(1, clock, price=0, provider="local-docker"))
    state = await b.check()
    assert (state.spent, state.blind, state.stopped) == ({}, 0, False)


async def test_reads_the_cap_from_the_environment_limit() -> None:
    clock = Clock()
    b = await budget(clock, host(1, clock, price=300))
    b.limits = LimitSet(Limit(daily={"USD": 600}), groups={"video": Limit(max_gpus=1)})
    assert b.caps == {"USD": 600}
    with pytest.raises(LaunchwrightError) as info:
        await b.guard()
    assert info.value.code == "gpu.budget.over"


async def test_keeps_the_other_limits_when_the_cap_changes() -> None:
    clock = Clock()
    b = await budget(clock)
    b.limits = LimitSet(Limit(max_gpus=4), groups={"video": Limit(max_gpus=1)})
    b.caps = {"USD": 5}
    assert b.limits == LimitSet(
        Limit(daily={"USD": 5}, max_gpus=4), groups={"video": Limit(max_gpus=1)}
    )
    b.caps = {}
    assert b.limits.environment == Limit(max_gpus=4)


async def test_says_that_no_daily_limit_is_set() -> None:
    clock = Clock()
    b = await budget(clock, host(1, clock, price=300))
    b.caps = {}
    state = await b.guard()
    assert (state.stopped, state.line()) == (False, "No daily limit")


async def test_measures_the_machines_of_its_own_environment_only() -> None:
    clock = Clock()
    store = MemoryFleetStore(environment="production")
    other = MemoryFleetStore(environment="staging", shared=store)
    await store.add_host(host(1, clock, price=100))
    await other.add_host(host(2, clock, price=900))
    b = Budget(CostMeter(store, clock), CAP, clock)
    usage = await b.usage()
    assert (usage.name, usage.environment.spent, usage.environment.gpus) == (
        "production",
        {"USD": 200},
        1,
    )
    assert (await b.check()).spent == {"USD": 200}
