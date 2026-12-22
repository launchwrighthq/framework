"""The strike rows, the host events and the environments of the memory fleet store."""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime, timedelta

import pytest
from launchwright.gpu import HostRecord, MemoryFleetStore, StrikeRecord
from launchwright.gpu.services.events import HOST_ADDED, HOST_STATE_CHANGED
from launchwright.kernel import EventBus, LaunchwrightError

from ...support.environments import CHECKS, StoreOf, host
from ...support.last_place import rents_for_the_last_place

NOW = datetime(2026, 11, 11, 8, 0, tzinfo=UTC)


def strike(strike_id: str, at: datetime, **changes: object) -> StrikeRecord:
    base = StrikeRecord(
        id=strike_id, provider="vast", machine="12", reason="no beat", at=at, owner="7"
    )
    return StrikeRecord(**{**base.__dict__, **changes})


async def test_leaves_one_row_when_the_same_strike_is_written_twice() -> None:
    store = MemoryFleetStore()
    await store.add_strike(strike("h1", NOW))
    await store.add_strike(strike("h1", NOW + timedelta(minutes=1), reason="slow start"))
    assert await store.strikes(NOW) == [strike("h1", NOW)]


async def test_lists_the_open_strikes_at_or_after_a_time() -> None:
    store = MemoryFleetStore()
    await store.add_strike(strike("h1", NOW - timedelta(seconds=1)))
    await store.add_strike(strike("h2", NOW + timedelta(minutes=1), note="slow disk"))
    await store.add_strike(strike("h3", NOW, owner=None))
    await store.add_strike(strike("h4", NOW, cleared_at=NOW))
    assert await store.strikes(NOW) == [
        strike("h3", NOW, owner=None),
        strike("h2", NOW + timedelta(minutes=1), note="slow disk"),
    ]


async def test_clears_every_open_strike_of_one_machine() -> None:
    store = MemoryFleetStore()
    later = NOW + timedelta(hours=1)
    await store.add_strike(strike("h1", NOW))
    await store.add_strike(strike("h2", NOW))
    await store.add_strike(strike("h3", NOW, machine="13"))
    await store.add_strike(strike("h4", NOW, provider="other"))
    assert await store.clear_strikes("vast", "12", later) == 2
    assert await store.clear_strikes("vast", "12", later) == 0
    assert [s.id for s in await store.strikes(NOW)] == ["h3", "h4"]


async def test_emits_a_host_event_on_add_and_on_each_state_change() -> None:
    seen: list[tuple[str, object]] = []
    bus = EventBus()
    bus.on(HOST_ADDED, lambda p: seen.append((HOST_ADDED.name, p["state"])))
    bus.on(HOST_STATE_CHANGED, lambda p: seen.append((HOST_STATE_CHANGED.name, p["state"])))
    store = MemoryFleetStore(events=bus)
    await store.add_host(
        HostRecord(
            id="h1",
            label="lw-speech-h1",
            pool="speech",
            shape="a100",
            provider="vast",
            trust="untrusted",
            price_minor=95,
            currency="USD",
            token_digest="d" * 64,
            services=("speech.transcribe",),
            created_at=NOW,
        )
    )
    await store.update_host_if("h1", "requested", state="starting")
    await store.update_host("h1", busy=1)
    await store.update_host("h1", state="dead")
    assert seen == [
        ("gpu.host_added", "requested"),
        ("gpu.host_state_changed", "starting"),
        ("gpu.host_state_changed", "dead"),
    ]


@pytest.mark.parametrize("check", CHECKS)
async def test_keeps_the_rules_of_two_environments(
    check: Callable[[StoreOf], Awaitable[None]],
) -> None:
    rows = MemoryFleetStore()
    await check(lambda environment: MemoryFleetStore(environment=environment, shared=rows))


async def test_gives_the_last_place_to_one_of_two_rents() -> None:
    store = MemoryFleetStore(environment="production")
    refusals = await asyncio.gather(*rents_for_the_last_place(store, store))
    assert sorted(r is None for r in refusals) == [False, True]
    assert len(await store.hosts()) == 1


async def test_refuses_a_host_id_that_another_environment_holds() -> None:
    store = MemoryFleetStore(environment="production")
    await store.add_host(host("h1"))
    with pytest.raises(LaunchwrightError) as info:
        await MemoryFleetStore(environment="staging", shared=store).add_host(host("h1"))
    assert info.value.code == "gpu.host.exists"
