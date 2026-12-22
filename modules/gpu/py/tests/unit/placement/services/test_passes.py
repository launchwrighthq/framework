"""The values of each pass: a ``PassSource`` changes the plan, the daily cap and the broker
URL of the next pass without a restart."""

from __future__ import annotations

from collections.abc import AsyncIterator
from datetime import timedelta
from typing import Any, cast

import dishka
import pytest
from dishka import AsyncContainer, Scope, provide
from launchwright.gpu import GpuModuleProvider
from launchwright.gpu.fleet import BROKER_URL, FakeGpuProvider, Fleet
from launchwright.gpu.placement import (
    PassSourceBinding,
    PassValues,
    PlacementRunner,
    Release,
    Rent,
    StaticLoads,
    StopAll,
    parse_plan,
)
from launchwright.kernel import LaunchwrightError, make_container
from launchwright.queue import QueueProvider
from launchwright.storage import StorageProvider

from ....support.control import make_node, waiting
from ....support.fleet import BROKER, Clock, fleet, plan
from ....support.groups import groups_plan

OTHER_BROKER = "https://broker-2.example.test"


class Source:
    """A pass source that a test sets. ``error`` makes the next read fail."""

    def __init__(self, values: PassValues | None = None) -> None:
        self.next = values or PassValues()
        self.error: Exception | None = None
        self.reads = 0

    async def values(self) -> PassValues:
        self.reads += 1
        if self.error is not None:
            raise self.error
        return self.next


def runner(f: Fleet, clock: Clock, source: Source) -> PlacementRunner:
    return PlacementRunner(f, StaticLoads(), f.budget, clock, passes=source)


async def idle_host(f: Fleet, clock: Clock) -> str:
    [host] = await f.rent("speech")
    since = clock() - timedelta(hours=2)
    await f.store.update_host(host.id, state="running", registered_at=since, last_work_at=since)
    return host.id


async def test_a_plan_with_max_zero_releases_an_idle_host_at_the_next_pass() -> None:
    clock = Clock()
    f = fleet(plan(pool={"min": 1}), clock)
    host = await idle_host(f, clock)
    source = Source()
    run = runner(f, clock, source)
    assert await run.run_once() == []
    source.next = PassValues(plan=plan(pool={"min": 0, "max": 0}))
    applied = await run.run_once()
    assert [a.action for a in applied] == [Release(host, "speech", "max")]
    assert f.plan.pools["speech"].max == 0


async def test_a_daily_cap_of_zero_stops_every_host_at_the_next_pass() -> None:
    clock = Clock()
    f = fleet(plan(pool={"min": 1}), clock)
    await idle_host(f, clock)
    source = Source(PassValues(daily={"USD": 0}))
    applied = await runner(f, clock, source).run_once()
    assert [type(a.action) for a in applied] == [StopAll]
    assert await f.store.hosts() == []


async def test_a_new_broker_url_reaches_the_env_of_the_next_host() -> None:
    clock = Clock()
    f = fleet(plan(pool={"min": 1}), clock)
    source = Source(PassValues(broker_url=OTHER_BROKER))
    [applied] = await runner(f, clock, source).run_once()
    assert isinstance(applied.action, Rent)
    machine = cast(FakeGpuProvider, f.manager.driver("fake")).machines
    [rented] = machine.values()
    assert rented.env[BROKER_URL] == OTHER_BROKER


async def test_a_value_of_none_keeps_the_value_of_the_container() -> None:
    clock = Clock()
    f = fleet(plan(pool={"min": 1}), clock)
    await runner(f, clock, Source()).run_once()
    [rented] = cast(FakeGpuProvider, f.manager.driver("fake")).machines.values()
    assert rented.env[BROKER_URL] == BROKER


async def test_a_source_error_after_a_good_read_keeps_the_last_values() -> None:
    clock = Clock()
    f = fleet(plan(), clock)
    source = Source(PassValues(daily={"USD": 9000}))
    run = runner(f, clock, source)
    await run.run_once()
    source.error = LaunchwrightError("app.passes.read", "the settings table is gone")
    assert await run.run_once() == []
    assert [e.code for e in run.problems] == ["app.passes.read"]
    assert f.budget is not None
    assert f.budget.caps == {"USD": 9000}


class ProjectPasses(dishka.Provider):
    """What a project binds after ``GpuModuleProvider``: its pass source."""

    scope = Scope.APP

    def __init__(self, source: Source) -> None:
        super().__init__()
        self.source = source

    @provide
    def pass_source(self) -> PassSourceBinding:
        return PassSourceBinding(self.source)


CONTAINER: dict[str, Any] = {
    "queue": {"default": "fake"},
    "storage": {"default": "fake"},
    "gpu": {
        "store": "memory",
        "fleet": {"brokerUrl": BROKER},
        "plan": {
            "shapes": {"a100": {"vramGb": 80, "maxPriceMinor": 250, "image": "img"}},
            "pools": {"speech": {"shape": "a100", "services": ["speech.transcribe"]}},
        },
    },
}


@pytest.fixture
async def opened() -> AsyncIterator[list[AsyncContainer]]:
    containers: list[AsyncContainer] = []
    yield containers
    for container in containers:
        await container.close()


async def test_the_container_runner_reads_the_source_that_a_project_binds(
    opened: list[AsyncContainer],
) -> None:
    source = Source(PassValues(broker_url=OTHER_BROKER))
    plain = make_container([QueueProvider(), StorageProvider(), GpuModuleProvider()], CONTAINER)
    bound = make_container(
        [QueueProvider(), StorageProvider(), GpuModuleProvider(), ProjectPasses(source)],
        CONTAINER,
    )
    opened.extend([plain, bound])
    assert (await plain.get(PlacementRunner)).passes is None
    runner = await bound.get(PlacementRunner)
    assert runner.passes is source
    await runner.run_once()
    assert runner.fleet.settings.broker_url == OTHER_BROKER


async def test_a_source_exception_is_wrapped_with_its_type() -> None:
    clock = Clock()
    f = fleet(plan(), clock)
    source = Source()
    source.error = RuntimeError("boom")
    with pytest.raises(LaunchwrightError) as info:
        await runner(f, clock, source).run_once()
    assert info.value.code == "gpu.placement.pass_source"
    assert info.value.context == {"error": "RuntimeError"}


async def test_a_source_error_never_stops_the_limits_and_holds_the_plan() -> None:
    clock = Clock()
    n = make_node(clock, parse_plan(groups_plan(groups={"video": {"daily": {"USD": 100}}})))
    [video] = await n.serve("video-long")
    [chat] = await n.serve("chat")
    await n.run()
    n.demand.error = LaunchwrightError("app.passes.read", "the settings table is gone")
    n.loads.values = {"text.chat": waiting(8)}
    await n.advance(hours=1)
    result = await n.run()
    assert [e.code for e in result.errors] == ["app.passes.read"]
    assert [(type(s.action), s.hosts) for s in result.applied] == [(Release, (video,))]
    assert [h.id for h in await n.hosts()] == [chat]
    assert any("pass source failed" in line for line in (await n.state())["notes"])
