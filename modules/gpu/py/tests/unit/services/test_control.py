"""The control loop of ``lw-fleet control``: passes until stop, the reapers, the owner lease and
the rent mark."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from datetime import timedelta
from pathlib import Path
from typing import Any

import pytest
from dishka import AsyncContainer
from launchwright.gpu import Fleet, GpuModuleProvider, GpuSettings, PlacementRunner
from launchwright.gpu.placement import MemoryLeases, Rent
from launchwright.gpu.placement.services.suppress import NO_BEAT, SLOW_START
from launchwright.gpu.services.control import ControlPass, FleetControl
from launchwright.kernel import make_container
from launchwright.queue import QueueProvider
from launchwright.storage import StorageProvider

POOL = "speech"


def config(*, pool_min: int = 0, interval: float = 3600.0, owned: list[str] | None = None) -> Any:
    return {
        "queue": {"default": "fake"},
        "storage": {"default": "fake"},
        "gpu": {
            "store": "memory",
            "fleet": {
                "default": "fake",
                "drivers": {"fake": {}},
                "brokerUrl": "https://broker.example.test",
                "environment": "dev-2",
            },
            "placement": {"intervalSeconds": interval},
            "budget": {"owned": owned if owned is not None else ["local-docker"]},
            "plan": {
                "shapes": {"a100": {"vramGb": 80, "maxPriceMinor": 250, "image": "img"}},
                "pools": {
                    POOL: {"shape": "a100", "services": ["speech.transcribe"], "min": pool_min}
                },
            },
        },
    }


@pytest.fixture
async def open_container() -> AsyncIterator[list[AsyncContainer]]:
    opened: list[AsyncContainer] = []
    yield opened
    for container in opened:
        await container.close()


async def control(
    opened: list[AsyncContainer], mark: Path | None = None, **options: Any
) -> FleetControl:
    container = make_container(
        [QueueProvider(), StorageProvider(), GpuModuleProvider()], config(**options)
    )
    opened.append(container)
    runner = await container.get(PlacementRunner)
    return FleetControl(runner, await container.get(GpuSettings), rent_mark=mark)


async def test_runs_passes_until_stop_and_rents_at_the_first(
    open_container: list[AsyncContainer],
) -> None:
    loop = await control(open_container, pool_min=1, interval=0.001)
    stop = asyncio.Event()
    seen: list[ControlPass] = []

    def report(result: ControlPass) -> None:
        seen.append(result)
        if len(seen) == 3:
            stop.set()

    assert await loop.run(stop, report) == 3
    assert [type(a.action) for a in seen[0].applied] == [Rent]
    assert [len(p.applied) for p in seen[1:]] == [0, 0]


async def test_a_stop_during_the_wait_ends_the_loop_at_once(
    open_container: list[AsyncContainer],
) -> None:
    loop = await control(open_container, interval=3600.0)
    stop = asyncio.Event()
    assert await loop.run(stop, lambda _: stop.set()) == 1


async def test_releases_a_silent_host_in_the_pass(open_container: list[AsyncContainer]) -> None:
    loop = await control(open_container)
    fleet: Fleet = loop.runner.fleet
    [host] = await fleet.rent(POOL)
    await fleet.store.update_host(host.id, created_at=host.created_at - timedelta(hours=3))
    result = await loop.run_pass()
    assert [h.id for h in result.silent] == [host.id]
    released = await fleet.store.get_host(host.id)
    assert released is not None
    assert released.release_reason == NO_BEAT


async def test_releases_a_host_past_the_ready_deadline_in_the_pass(
    open_container: list[AsyncContainer],
) -> None:
    loop = await control(open_container)
    fleet: Fleet = loop.runner.fleet
    [host] = await fleet.rent(POOL)
    deadline = loop.settings.watchdog.ready_deadline_seconds
    await fleet.store.update_host(
        host.id,
        state="running",
        created_at=host.created_at - timedelta(seconds=deadline),
        registered_at=host.created_at,
        last_beat_at=host.created_at,
        service_states=[
            {"name": "speech.transcribe", "state": "starting", "ready": 0, "live": 1, "restarts": 0}
        ],
    )
    result = await loop.run_pass()
    assert [h.id for h in result.slow] == [host.id]
    assert list(result.silent) == []
    released = await fleet.store.get_host(host.id)
    assert released is not None
    assert released.release_reason == SLOW_START


async def test_reaps_nothing_while_another_runner_holds_the_lease(
    open_container: list[AsyncContainer],
) -> None:
    loop = await control(open_container)
    fleet: Fleet = loop.runner.fleet
    [host] = await fleet.rent(POOL)
    await fleet.store.update_host(host.id, created_at=host.created_at - timedelta(hours=3))
    leases = MemoryLeases()
    assert await leases.lease("other control").acquire()
    loop.runner.lease = leases.lease("this control")
    result = await loop.run_pass()
    assert result.owner is False
    assert list(result.silent) == []
    kept = await fleet.store.get_host(host.id)
    assert kept is not None
    assert kept.live


async def test_writes_the_rent_mark_while_a_rented_host_lives(
    open_container: list[AsyncContainer], tmp_path: Path
) -> None:
    mark = tmp_path / "run" / "gpu.control.renting"
    loop = await control(open_container, mark)
    fleet: Fleet = loop.runner.fleet
    [host] = await fleet.rent(POOL)
    assert (await loop.run_pass()).renting is True
    assert mark.read_text(encoding="utf-8") == f"{host.id} fake\n"
    await fleet.down("test stop")
    assert (await loop.run_pass()).renting is False
    assert not mark.exists()


async def test_writes_no_rent_mark_for_an_owned_host(
    open_container: list[AsyncContainer], tmp_path: Path
) -> None:
    mark = tmp_path / "gpu.control.renting"
    loop = await control(open_container, mark, owned=["fake"])
    await loop.runner.fleet.rent(POOL)
    assert (await loop.run_pass()).renting is False
    assert not mark.exists()


async def test_removes_the_rent_mark_on_exit(
    open_container: list[AsyncContainer], tmp_path: Path
) -> None:
    mark = tmp_path / "gpu.control.renting"
    loop = await control(open_container, mark)
    await loop.runner.fleet.rent(POOL)
    stop = asyncio.Event()
    marked: list[bool] = []

    def report(result: ControlPass) -> None:
        marked.append(mark.exists())
        stop.set()

    await loop.run(stop, report)
    assert marked == [True]
    assert not mark.exists()
