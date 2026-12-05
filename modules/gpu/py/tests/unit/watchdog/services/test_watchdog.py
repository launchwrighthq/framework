"""The watchdog destroys a host whose broker beat stops, within its deadline."""

from __future__ import annotations

import asyncio
from datetime import timedelta
from pathlib import Path
from typing import Any, cast

import pytest
from launchwright.gpu import HostRecord
from launchwright.gpu.fleet import FakeGpuProvider, Fleet, Shape
from launchwright.gpu.placement.services.suppress import SLOW_START
from launchwright.gpu.watchdog import BeatFile, HostWatchdog, reap_silent, reap_slow
from launchwright.kernel import LaunchwrightError

from ....support.fleet import IMAGE, Clock, fleet, plan

DEADLINE = 900.0
READY_DEADLINE = 2400.0
CHECK = 60.0
SHAPE = Shape(name="a100", vram_gb=80, max_price_minor=250)


class Beat:
    def __init__(self) -> None:
        self.at: float | None = None

    def last_beat(self) -> float | None:
        return self.at


class Ticker:
    def __init__(self) -> None:
        self.now = 1_000_000.0

    def __call__(self) -> float:
        return self.now


def rented() -> tuple[FakeGpuProvider, str]:
    provider = FakeGpuProvider()
    machine = provider.create(SHAPE, IMAGE, {}, None, label="lw-speech-1")
    return provider, machine.id


def test_a_silent_broker_ends_the_host_before_the_deadline() -> None:
    provider, machine_id = rented()
    beat, clock = Beat(), Ticker()
    dog = HostWatchdog(
        provider, machine_id, beat, deadline_seconds=DEADLINE, check_seconds=CHECK, clock=clock
    )
    beat.at = clock.now
    destroyed_at = None
    for _ in range(40):
        clock.now += CHECK
        if dog.check().destroy:
            destroyed_at = clock.now
            break
    assert destroyed_at is not None
    assert destroyed_at - beat.at <= DEADLINE
    assert provider.destroyed == [machine_id]


def test_a_beating_host_lives() -> None:
    provider, machine_id = rented()
    beat, clock = Beat(), Ticker()
    dog = HostWatchdog(
        provider, machine_id, beat, deadline_seconds=DEADLINE, check_seconds=CHECK, clock=clock
    )
    for _ in range(100):
        clock.now += CHECK
        beat.at = clock.now - 30
        assert not dog.check().destroy
    assert provider.destroyed == []


def test_a_host_that_never_beat_counts_from_its_start() -> None:
    provider, machine_id = rented()
    clock = Ticker()
    dog = HostWatchdog(
        provider, machine_id, Beat(), deadline_seconds=DEADLINE, check_seconds=CHECK, clock=clock
    )
    clock.now += DEADLINE - CHECK - 1
    assert not dog.check().destroy
    clock.now += 2
    assert dog.check().destroy


def test_a_refused_destroy_is_tried_again() -> None:
    provider, machine_id = rented()
    calls: list[str] = []

    def refuse(machine: str) -> None:
        calls.append(machine)
        if len(calls) == 1:
            raise LaunchwrightError("gpu.provider.unreachable", "no answer")
        FakeGpuProvider.destroy(provider, machine)

    provider.destroy = refuse  # type: ignore[method-assign]
    clock = Ticker()
    dog = HostWatchdog(
        provider, machine_id, Beat(), deadline_seconds=DEADLINE, check_seconds=CHECK, clock=clock
    )
    clock.now += DEADLINE
    first = dog.check()
    assert first.destroy
    assert first.error == "gpu.provider.unreachable"
    assert not dog.destroyed
    clock.now += CHECK
    assert dog.check().error is None
    assert dog.destroyed
    assert provider.destroyed == [machine_id]


async def test_run_stops_after_the_self_destroy(tmp_path: Path) -> None:
    provider, machine_id = rented()
    beat = BeatFile(tmp_path / "broker-beat")
    clock = Ticker()
    dog = HostWatchdog(
        provider,
        machine_id,
        beat,
        deadline_seconds=2.0,
        check_seconds=0.01,
        clock=clock,
        started=clock.now - 10,
    )
    verdict = await asyncio.wait_for(dog.run(asyncio.Event()), timeout=2)
    assert verdict is not None
    assert verdict.destroy
    assert provider.destroyed == [machine_id]


async def test_the_control_reaper_destroys_hosts_with_an_old_beat() -> None:
    clock = Clock()
    f = fleet(plan(), clock)
    silent, fresh, booting = await f.rent("speech", count=3)
    await f.store.update_host(silent.id, state="running", last_beat_at=clock())
    clock.advance(seconds=DEADLINE)
    await f.store.update_host(fresh.id, state="running", last_beat_at=clock())
    reaped = await reap_silent(f, deadline_seconds=DEADLINE, boot_grace_seconds=1200)
    assert [h.id for h in reaped] == [silent.id]
    driver = cast(FakeGpuProvider, f.manager.driver("fake"))
    assert driver.destroyed == [silent.machine_id]
    clock.advance(seconds=1200)
    reaped = await reap_silent(f, deadline_seconds=DEADLINE, boot_grace_seconds=1200)
    assert sorted(h.id for h in reaped) == sorted([fresh.id, booting.id])
    assert (await f.store.get_host(booting.id)) is not None


def service_states(state: str) -> list[dict[str, Any]]:
    report = {"name": "speech.transcribe", "ready": 0, "live": 1, "restarts": 0}
    return [{**report, "state": state}]


async def beat(f: Fleet, host_id: str, state: str = "starting") -> None:
    """One beat of a host whose services have ``state``, as the broker stores it."""
    now = f.clock()
    changes: dict[str, Any] = {"ready_at": now} if state == "ready" else {}
    await f.store.update_host(
        host_id,
        state="running",
        registered_at=now,
        last_beat_at=now,
        service_states=service_states(state),
        **changes,
    )


async def test_releases_a_host_that_beats_and_is_not_ready_at_the_ready_deadline() -> None:
    clock = Clock()
    f = fleet(plan(), clock)
    slow, ready = await f.rent("speech", count=2)
    await beat(f, slow.id)
    await beat(f, ready.id, "ready")
    clock.advance(seconds=1)
    [young] = await f.rent("speech")
    await beat(f, young.id)
    clock.advance(seconds=READY_DEADLINE - 2)
    assert await reap_slow(f, deadline_seconds=READY_DEADLINE) == []
    clock.advance(seconds=1)
    reaped = await reap_slow(f, deadline_seconds=READY_DEADLINE)
    assert [(h.id, h.release_reason) for h in reaped] == [(slow.id, SLOW_START)]
    driver = cast(FakeGpuProvider, f.manager.driver("fake"))
    assert driver.destroyed == [slow.machine_id]
    assert [h.id for h in await f.store.hosts()] == [ready.id, young.id]


async def test_a_slow_host_gives_its_machine_a_strike_and_a_ready_host_gives_none() -> None:
    clock = Clock()
    offers = [{"priceMinor": 90, "machine": "m-1", "owner": "o-1"}]
    f = fleet(plan(), clock, drivers={"fake": {"offers": offers}})
    slow, ready = await f.rent("speech", count=2)
    await beat(f, slow.id)
    await beat(f, ready.id, "ready")
    clock.advance(seconds=READY_DEADLINE)
    await reap_slow(f, deadline_seconds=READY_DEADLINE)
    await f.release(ready.id, SLOW_START)
    found = await f.store.strikes(clock() - timedelta(days=1))
    assert [(s.id, s.provider, s.machine, s.owner, s.reason) for s in found] == [
        (slow.id, "fake", "m-1", "o-1", "slow start")
    ]


@pytest.mark.parametrize(
    "served",
    [{"last_work_at": True}, {"service_states": service_states("ready")}],
    ids=["did work", "stored report is ready"],
)
async def test_keeps_a_host_that_served_before_the_broker_stamped_ready_times(
    served: dict[str, Any],
) -> None:
    clock = Clock()
    f = fleet(plan(), clock)
    [host] = await f.rent("speech")
    await beat(f, host.id)
    changes = {k: clock() if v is True else v for k, v in served.items()}
    await f.store.update_host(host.id, **changes)
    clock.advance(seconds=READY_DEADLINE)
    assert await reap_slow(f, deadline_seconds=READY_DEADLINE) == []


async def test_keeps_a_host_that_becomes_ready_after_the_pass_listed_it() -> None:
    clock = Clock()
    f = fleet(plan(), clock)
    [host] = await f.rent("speech")
    await beat(f, host.id)
    clock.advance(seconds=READY_DEADLINE)
    listed = await f.store.hosts()
    await beat(f, host.id, "ready")

    async def stale(**_: Any) -> list[HostRecord]:
        return listed

    f.store.hosts = stale  # type: ignore[method-assign]
    assert await reap_slow(f, deadline_seconds=READY_DEADLINE) == []
    stored = await f.store.get_host(host.id)
    assert stored is not None
    assert stored.live


async def test_takes_the_ready_deadline_of_the_pool_before_the_setting() -> None:
    clock = Clock()
    f = fleet(plan(pool={"ready-deadline-seconds": 600}), clock)
    [host] = await f.rent("speech")
    await beat(f, host.id)
    clock.advance(seconds=599)
    assert await reap_slow(f, deadline_seconds=READY_DEADLINE) == []
    clock.advance(seconds=1)
    assert [h.id for h in await reap_slow(f, deadline_seconds=READY_DEADLINE)] == [host.id]


async def test_takes_the_setting_for_a_host_of_a_pool_that_the_plan_no_longer_names() -> None:
    clock = Clock()
    f = fleet(plan(pool={"ready-deadline-seconds": 0}), clock)
    [host] = await f.rent("speech")
    await beat(f, host.id)
    await f.store.update_host(host.id, pool="retired")
    clock.advance(seconds=READY_DEADLINE)
    assert [h.id for h in await reap_slow(f, deadline_seconds=READY_DEADLINE)] == [host.id]


async def test_a_ready_deadline_of_zero_keeps_a_slow_host() -> None:
    clock = Clock()
    f = fleet(plan(pool={"ready-deadline-seconds": 0}), clock)
    [by_pool] = await f.rent("speech")
    await beat(f, by_pool.id)
    clock.advance(days=2)
    assert await reap_slow(f, deadline_seconds=READY_DEADLINE) == []
    by_setting = fleet(plan(), clock)
    [host] = await by_setting.rent("speech")
    await beat(by_setting, host.id)
    clock.advance(days=2)
    assert await reap_slow(by_setting, deadline_seconds=0) == []


async def test_keeps_a_registered_host_that_never_sent_a_services_report() -> None:
    """Such a host has no ready time to read: the silent reaper ends it when its beat stops."""
    clock = Clock()
    f = fleet(plan(), clock)
    [host] = await f.rent("speech")
    await f.store.update_host(host.id, state="running", registered_at=clock(), last_beat_at=clock())
    clock.advance(seconds=READY_DEADLINE)
    assert await reap_slow(f, deadline_seconds=READY_DEADLINE) == []
