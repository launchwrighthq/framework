"""The placement runner places model copies into free VRAM."""

from __future__ import annotations

from launchwright.gpu.fleet import Fleet
from launchwright.gpu.placement import (
    Applied,
    FleetPlan,
    Load,
    PlacementRunner,
    Rent,
    ServiceLoad,
    StaticLoads,
    Unload,
)
from launchwright.gpu.testing import FakeCopyHosts

from ....support.fleet import Clock, fleet, plan

TRANSCRIBE = "speech.transcribe"
VOICE = "speech.voice"


def copy_plan() -> FleetPlan:
    # One a100 host has 80 000 MB: one copy of each model fits, both together do not.
    return plan(
        pool={"services": [TRANSCRIBE, VOICE], "idle-seconds": 3600},
        models={
            TRANSCRIBE: {"vram-mb": 50_000},
            VOICE: {"vram-mb": 40_000},
        },
    )


async def running_host(f: Fleet, clock: Clock) -> str:
    [host] = await f.rent("speech")
    await f.store.update_host(host.id, state="running", registered_at=clock())
    return host.id


def runner(
    f: Fleet, clock: Clock, copies: FakeCopyHosts, waited: float | None = None
) -> PlacementRunner:
    loads = {} if waited is None else {TRANSCRIBE: ServiceLoad(1, 0, waited)}
    return PlacementRunner(f, StaticLoads(loads), f.budget, clock, copies=copies)


async def test_loads_a_queued_model_into_the_free_vram_of_a_running_host() -> None:
    clock = Clock()
    f = fleet(copy_plan(), clock)
    host = await running_host(f, clock)
    copies = FakeCopyHosts(f.plan, clock)
    results = await runner(f, clock, copies, waited=60).run_once()
    assert results == [Applied(Load(host, TRANSCRIBE, "free room"), (host,))]
    assert [c.service for c in copies.copies[host]] == [TRANSCRIBE]
    assert len(await f.store.hosts()) == 1


async def test_unloads_a_copy_that_was_idle_for_the_unload_time() -> None:
    clock = Clock()
    f = fleet(copy_plan(), clock)
    host = await running_host(f, clock)
    copies = FakeCopyHosts(f.plan, clock)
    await copies.load(host, VOICE)
    clock.advance(minutes=11)
    results = await runner(f, clock, copies).run_once()
    assert results == [Applied(Unload(host, VOICE, "idle"), (host,))]
    assert copies.copies[host] == []


async def test_evicts_an_idle_copy_to_load_a_queued_model() -> None:
    clock = Clock()
    f = fleet(copy_plan(), clock)
    host = await running_host(f, clock)
    copies = FakeCopyHosts(f.plan, clock)
    await copies.load(host, VOICE)
    clock.advance(minutes=5)
    results = await runner(f, clock, copies, waited=60).run_once()
    assert [r.action for r in results] == [
        Unload(host, VOICE, f"evicted for {TRANSCRIBE}"),
        Load(host, TRANSCRIBE, "after eviction"),
    ]
    assert [c.service for c in copies.copies[host]] == [TRANSCRIBE]


async def test_rents_one_host_only_when_no_running_host_has_room() -> None:
    clock = Clock()
    f = fleet(copy_plan(), clock)
    host = await running_host(f, clock)
    copies = FakeCopyHosts(f.plan, clock)
    await copies.load(host, VOICE)
    copies.use(host, VOICE, busy=1)
    run = runner(f, clock, copies, waited=60)
    [rented] = await run.run_once()
    assert rented.action == Rent("speech", 1, "copies")
    assert len(await f.store.hosts()) == 2
    # The rented host does not run yet. Its VRAM counts as room, so no second rent.
    assert await run.run_once() == []


async def test_waits_the_rent_time_before_a_copy_rents_a_host() -> None:
    clock = Clock()
    f = fleet(copy_plan(), clock)
    host = await running_host(f, clock)
    copies = FakeCopyHosts(f.plan, clock)
    await copies.load(host, VOICE)
    copies.use(host, VOICE, busy=1)
    assert await runner(f, clock, copies, waited=5).plan() == []
