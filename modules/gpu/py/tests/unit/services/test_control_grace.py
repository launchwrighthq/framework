"""The grace after a gap: after a suspend or a broker gap, a pass releases, drains and reaps
nothing until the grace ends, and a budget stop still destroys."""

from __future__ import annotations

from datetime import timedelta
from typing import Any

from launchwright.gpu import GpuSettings
from launchwright.gpu.fleet import Fleet
from launchwright.gpu.placement import PlacementRunner, StaticLoads, StopAll
from launchwright.gpu.placement.services.suppress import NO_BEAT, SLOW_START
from launchwright.gpu.services.control import FleetControl

from ...support.fleet import Clock, fleet, plan

GRACE = 900.0


class Monotonic:
    """A monotonic clock that a test moves. A suspend moves the wall clock and not this one."""

    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


def control(
    f: Fleet, clock: Clock, mono: Monotonic, *, grace: float = GRACE, **placement: Any
) -> FleetControl:
    settings = GpuSettings.model_validate(
        {"placement": {"intervalSeconds": 30, "resumeGraceSeconds": grace, **placement}}
    )
    runner = PlacementRunner(f, StaticLoads(), f.budget, clock)
    return FleetControl(runner, settings, monotonic=mono)


async def beating_host(f: Fleet, clock: Clock) -> str:
    [host] = await f.rent("speech")
    await f.store.update_host(
        host.id, state="running", registered_at=clock(), last_beat_at=clock(), last_work_at=clock()
    )
    return host.id


async def live(f: Fleet, host_id: str) -> bool:
    found = await f.store.get_host(host_id)
    assert found is not None
    return found.live


async def test_a_wall_clock_jump_holds_the_idle_release_and_the_silent_reap() -> None:
    clock, mono = Clock(), Monotonic()
    f = fleet(plan(), clock)
    host = await beating_host(f, clock)
    loop = control(f, clock, mono)
    first = await loop.run_pass()
    assert first.grace_until is None
    clock.advance(hours=1)
    mono.now += 30
    held = await loop.run_pass()
    assert held.grace_until == clock() + timedelta(seconds=GRACE)
    assert (held.applied, held.silent) == ([], [])
    assert await live(f, host)


async def test_a_budget_stop_still_destroys_inside_the_grace() -> None:
    clock, mono = Clock(), Monotonic()
    f = fleet(plan(pool={"min": 1}), clock)
    host = await beating_host(f, clock)
    loop = control(f, clock, mono)
    await loop.run_pass()
    clock.advance(hours=1)
    assert f.budget is not None
    f.budget.caps = {"USD": 0}
    held = await loop.run_pass()
    assert held.grace_until is not None
    assert [type(a.action) for a in held.applied] == [StopAll]
    assert not await live(f, host)


async def test_a_silent_host_is_reaped_at_the_first_pass_after_the_grace() -> None:
    clock, mono = Clock(), Monotonic()
    f = fleet(plan(pool={"min": 1}), clock)
    host = await beating_host(f, clock)
    loop = control(f, clock, mono)
    await loop.run_pass()
    clock.advance(hours=1)
    await loop.run_pass()
    for _ in range(int(GRACE // 60)):
        clock.advance(seconds=60)
        mono.now += 60
        after = await loop.run_pass()
    assert after.grace_until is None
    assert [h.id for h in after.silent] == [host]
    found = await f.store.get_host(host)
    assert found is not None
    assert found.release_reason == NO_BEAT


async def test_a_wall_clock_jump_holds_the_slow_start_reap_until_the_grace_ends() -> None:
    clock, mono = Clock(), Monotonic()
    f = fleet(plan(pool={"min": 1, "ready-deadline-seconds": 1800}), clock)
    host = await beating_host(f, clock)
    starting = {"name": "speech.transcribe", "state": "starting", "ready": 0, "live": 1}
    await f.store.update_host(
        host, last_work_at=None, service_states=[{**starting, "restarts": 0}]
    )
    loop = control(f, clock, mono)
    await loop.run_pass()
    clock.advance(hours=1)
    held = await loop.run_pass()
    assert held.grace_until is not None
    assert list(held.slow) == []
    assert await live(f, host)
    for _ in range(int(GRACE // 60)):
        clock.advance(seconds=60)
        mono.now += 60
        await f.store.update_host(host, last_beat_at=clock())
        after = await loop.run_pass()
    assert after.grace_until is None
    assert [h.id for h in after.slow] == [host]
    found = await f.store.get_host(host)
    assert found is not None
    assert found.release_reason == SLOW_START


async def test_the_first_pass_opens_a_grace_when_the_newest_beat_is_old() -> None:
    clock, mono = Clock(), Monotonic()
    f = fleet(plan(), clock)
    host = await beating_host(f, clock)
    clock.advance(hours=1)
    held = await control(f, clock, mono).run_pass()
    assert held.grace_until == clock() + timedelta(seconds=GRACE)
    assert await live(f, host)


async def test_a_wall_clock_ahead_of_the_monotonic_clock_opens_a_grace() -> None:
    clock, mono = Clock(), Monotonic()
    f = fleet(plan(pool={"min": 1}), clock)
    await beating_host(f, clock)
    loop = control(f, clock, mono, gapSeconds=600)
    await loop.run_pass()
    clock.advance(seconds=500)
    mono.now += 500
    assert (await loop.run_pass()).grace_until is None
    clock.advance(seconds=610)
    assert (await loop.run_pass()).grace_until is not None


async def test_a_grace_of_zero_reaps_a_silent_host_after_a_jump() -> None:
    clock, mono = Clock(), Monotonic()
    f = fleet(plan(pool={"min": 1}), clock)
    host = await beating_host(f, clock)
    loop = control(f, clock, mono, grace=0)
    await loop.run_pass()
    clock.advance(hours=1)
    result = await loop.run_pass()
    assert result.grace_until is None
    assert [h.id for h in result.silent] == [host]


async def test_hold_until_holds_the_reapers_until_that_time() -> None:
    clock, mono = Clock(), Monotonic()
    f = fleet(plan(), clock)
    host = await beating_host(f, clock)
    loop = control(f, clock, mono, grace=0)
    await loop.run_pass()
    until = clock() + timedelta(hours=2)
    loop.hold_until(until)
    clock.advance(hours=1)
    mono.now += 3600
    held = await loop.run_pass()
    assert held.grace_until == until
    assert await live(f, host)


def test_the_gap_defaults_to_four_intervals_and_at_least_two_minutes() -> None:
    def gap(interval: float) -> float:
        settings = GpuSettings.model_validate({"placement": {"intervalSeconds": interval}})
        return settings.placement.gap

    assert (gap(10), gap(60)) == (120.0, 240.0)
