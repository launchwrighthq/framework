"""The state of a pass, the demand of the project, the live settings and the limit events."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

import pytest
from launchwright.gpu import LIMIT_REACHED, LIMIT_WARNING, PoolDemand
from launchwright.gpu.placement import MemoryLeases, PassValues, Release, Rent, parse_plan
from launchwright.gpu.services.live import StaticLive
from launchwright.gpu.services.store import MemoryFleetStore
from launchwright.kernel import EventBus, LaunchwrightError

from ....support.control import make_node, waiting
from ....support.fleet import Clock
from ....support.groups import groups_plan


@pytest.mark.parametrize(
    ("want", "machines", "cut"),
    [(3, 2, "want 3 is above max 2"), (2, 2, None), (1, 1, None)],
)
async def test_a_want_rents_up_to_the_live_max(want: int, machines: int, cut: str | None) -> None:
    n = make_node(
        Clock(),
        parse_plan(groups_plan(pools={"chat": {"max": 9}})),
        live=StaticLive({"gpu.pool.chat.max": 2}),
    )
    n.demand.next = PassValues(demand={"chat": PoolDemand(want=want)})
    await n.run()
    assert await n.count("chat") == machines
    assert (await n.pool("chat"))["cut"] == cut
    lines = [line for line in (await n.state())["notes"] if line.startswith("pool chat")]
    assert lines == ([] if cut is None else [f"pool chat: {cut}"])


async def test_a_limit_cuts_a_want_and_the_state_says_so() -> None:
    n = make_node(Clock(), parse_plan(groups_plan(groups={"chat": {"max-gpus": 1}})))
    n.demand.next = PassValues(demand={"chat": PoolDemand(want=2)})
    await n.run()
    await n.run()
    assert await n.count("chat") == 1
    assert (await n.pool("chat"))["cut"] == "want 2: group chat at 1 of 1 GPUs"


async def test_the_cap_and_the_idle_time_of_the_demand_hold_for_one_pass() -> None:
    clock = Clock()
    n = make_node(clock)
    n.loads.values = {"text.chat": waiting()}
    n.demand.next = PassValues(demand={"chat": PoolDemand(cap=0)})
    assert (await n.run()).applied == []
    n.loads.values = {}
    [host] = await n.serve("chat")
    n.demand.next = PassValues(demand={"chat": PoolDemand(idle_seconds=900)})
    await n.advance(seconds=600)
    assert (await n.run()).applied == []
    n.demand.next = PassValues()
    assert [step.action for step in (await n.run()).applied] == [Release(host, "chat", "idle")]


async def test_the_idle_time_starts_when_the_project_stops_naming_a_machine() -> None:
    clock = Clock()
    n = make_node(clock)
    [host] = await n.serve("chat")
    n.demand.next = PassValues(demand={"chat": PoolDemand(cap=0, in_use=(host,))})
    await n.advance(hours=1)
    assert (await n.run()).applied == []
    n.demand.next = PassValues()
    await n.advance(seconds=299)
    assert (await n.run()).applied == []
    await n.advance(seconds=1)
    assert [type(s.action) for s in (await n.run()).applied] == [Release]


async def test_a_job_with_a_group_rents_a_machine_of_that_group() -> None:
    plan = parse_plan(
        groups_plan(
            groups={"livestream": {"cards": ["small"]}},
            pools={
                "live": {"group": "livestream", "services": ["video.long"], "own-jobs-only": True}
            },
        )
    )
    n = make_node(Clock(), plan)
    n.loads.values = {"video.long": waiting(0, livestream=1)}
    await n.run()
    assert [h.pool for h in await n.hosts()] == ["live"]
    n.loads.values = {"video.long": waiting()}
    await n.run()
    assert await n.count("video-long") == 1
    waits = {row["name"]: row for row in (await n.state())["groups"]}
    assert set(waits) == {"chat", "video", "livestream"}


async def test_a_live_change_works_in_the_next_pass_and_its_removal_too() -> None:
    clock, live = Clock(), StaticLive()
    n = make_node(clock, live=live)
    await n.run()
    live.current["gpu.pool.chat.min"] = 1
    assert [type(s.action) for s in (await n.run()).applied] == [Rent]
    live.current.clear()
    [host] = await n.hosts()
    await n.beat(host.id)
    await n.advance(seconds=300)
    assert [type(s.action) for s in (await n.run()).applied] == [Release]


async def test_a_live_value_wins_over_the_pass_source() -> None:
    live = StaticLive({"gpu.limit.daily": {"USD": 700}, "gpu.pool.chat.max": 1})
    n = make_node(Clock(), live=live)
    source = parse_plan(groups_plan(pools={"chat": {"max": 5}, "video-long": {"max": 5}}))
    n.demand.next = PassValues(plan=source, daily={"USD": 300})
    await n.run()
    assert {name: pool.max for name, pool in n.fleet.plan.pools.items()} == {
        "chat": 1,
        "video-long": 5,
    }
    assert (await n.limit("environment", "production"))["daily"] == {"USD": 700}
    live.current.clear()
    await n.run()
    assert n.fleet.plan.pools["chat"].max == 5
    assert (await n.limit("environment", "production"))["daily"] == {"USD": 300}


async def test_a_setting_of_a_group_that_left_the_plan_is_listed_as_unused() -> None:
    live = StaticLive({"gpu.group.calls.idle_seconds": 60})
    n = make_node(Clock(), live=live)
    await n.run()
    assert "gpu.group.calls.idle_seconds" in str((await n.state())["unused"])
    assert live.current == {"gpu.group.calls.idle_seconds": 60}


class DownSource:
    """A live source whose database does not answer."""

    async def values(self) -> Mapping[str, Any]:
        raise LaunchwrightError("config.load", "the database does not answer")


async def test_a_new_process_rents_nothing_before_its_first_live_read() -> None:
    n = make_node(Clock(), live=DownSource())
    n.loads.values = {"text.chat": waiting()}
    result = await n.run()
    assert [e.code for e in result.errors] == ["config.load"]
    assert await n.hosts() == []


async def test_a_limit_sends_one_warning_and_one_reached_event_a_day() -> None:
    clock, leases = Clock(), MemoryLeases()
    first = MemoryFleetStore(environment="production")
    sent: list[tuple[str, str, str]] = []
    nodes = []
    for holder in ("one", "two"):
        bus = EventBus()
        for event in (LIMIT_WARNING, LIMIT_REACHED):
            bus.on(event, lambda p, name=event.name: sent.append((name, p["level"], p["day"])))
        store = MemoryFleetStore(environment="production", shared=first)
        nodes.append(
            make_node(
                clock,
                parse_plan(groups_plan(groups={"video": {"daily": {"USD": 100}}})),
                store=store,
                events=bus,
                lease=leases.lease(holder, "production"),
            )
        )
    await nodes[0].serve("video-long", busy=1)
    for turn in range(10):
        await nodes[0].advance(minutes=10)
        await nodes[turn % 2].run()
        await nodes[turn % 2].control.runner.close()
    day = f"{clock():%Y-%m-%d}"
    assert sent == [
        ("gpu.limit_warning", "group", day),
        ("gpu.limit_reached", "group", day),
    ]


async def test_a_wait_reason_keeps_its_start_and_a_rent_clears_the_error() -> None:
    clock = Clock()
    n = make_node(clock)
    for name in ("vast", "runpod"):
        config = n.supplier(name).config
        n.supplier(name).config = config.model_copy(update={"offers": []})
    n.loads.values = {"text.chat": waiting()}
    await n.run()
    first = await n.pool("chat")
    assert first["reason"] == "no_capacity"
    await n.advance(minutes=5)
    await n.run()
    again = await n.pool("chat")
    assert (again["since"], again["error"]) == (first["since"], first["error"])
    assert again["error"].startswith("gpu.fleet.no_capacity: ")
    live = make_node(clock, store=n.store)
    live.loads.values = n.loads.values
    await live.run()
    cleared = await live.pool("chat")
    assert (cleared["reason"], cleared["since"], cleared["error"]) == (None, None, None)
