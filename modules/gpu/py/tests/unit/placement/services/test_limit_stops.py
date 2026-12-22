"""The limits through whole passes of the control loop: what rents, what stops and when."""

from __future__ import annotations

import asyncio
from datetime import timedelta
from typing import Any

import pytest
from launchwright.gpu.placement import (
    PassValues,
    PlacementRunner,
    PoolDemand,
    Release,
    Rent,
    Resume,
    StaticLoads,
    Stop,
    StopAll,
    parse_plan,
)
from launchwright.gpu.services.control import ControlPass
from launchwright.gpu.services.fleet_state import iso
from launchwright.gpu.services.live import StaticLive
from launchwright.kernel import LaunchwrightError

from ....support.control import Node, make_node, waiting
from ....support.fleet import Clock, fleet
from ....support.groups import groups_plan

SMALL = {"priceMinor": 40, "gpuName": "RTX 4090", "vramGb": 24}
#: The price of the ``video`` machine at the first supplier, per hour.
VIDEO_PRICE = 100


def kinds(result: ControlPass) -> list[type]:
    return [type(step.action) for step in result.applied]


def node(clock: Clock, *, groups: dict[str, Any] | None = None, **options: Any) -> Node:
    return make_node(clock, parse_plan(groups_plan(groups=groups or {})), **options)


async def at_the_video_limit(clock: Clock, **options: Any) -> tuple[Node, str, str]:
    """A free and a busy ``video`` machine that used up the daily limit of the group."""
    n = node(clock, groups={"video": {"daily": {"USD": 2 * VIDEO_PRICE}}}, **options)
    [free] = await n.serve("video-long")
    [busy] = await n.serve("video-long", busy=1)
    await n.advance(hours=1)
    return n, free, busy


async def test_a_group_at_its_limit_stops_while_another_group_rents() -> None:
    clock = Clock()
    n, free, busy = await at_the_video_limit(clock)
    n.loads.values = {"text.chat": waiting(), "video.long": waiting(8)}
    result = await n.run()
    assert kinds(result) == [Stop, Release, Rent]
    assert not (await n.host(free)).live
    assert (await n.host(busy)).live
    assert await n.count("chat") == 1
    pool = await n.pool("video-long")
    assert (pool["reason"], pool["text"]) == (
        "limit",
        "group video at 200 of 200 USD minor units",
    )
    await n.beat(busy, busy=0)
    await n.run()
    assert await n.count("video-long") == 0


async def test_a_busy_machine_gets_the_built_in_grace_once_and_ends_at_it() -> None:
    clock = Clock()
    n, _, busy = await at_the_video_limit(clock)
    await n.run()
    end = iso(clock() + timedelta(seconds=600))
    assert await n.stops_at(busy) == end
    await n.advance(seconds=599)
    assert kinds(await n.run()) == []
    held = await n.host(busy)
    assert (held.live, held.drain, held.state) == (True, False, "running")
    assert await n.stops_at(busy) == end
    await n.advance(seconds=1)
    assert kinds(await n.run()) == [Release]


@pytest.mark.parametrize(
    ("limit", "defaults", "group", "live", "seconds"),
    [
        ({"graceSeconds": 60}, {}, {}, {}, 60),
        ({"graceSeconds": 60}, {"grace-seconds": 120}, {}, {}, 120),
        ({"graceSeconds": 60}, {"grace-seconds": 120}, {"grace-seconds": 180}, {}, 180),
        ({}, {}, {"grace-seconds": 180}, {"gpu.group.video.grace_seconds": 240}, 240),
    ],
)
async def test_the_nearest_level_gives_the_grace(
    limit: dict[str, Any],
    defaults: dict[str, Any],
    group: dict[str, Any],
    live: dict[str, Any],
    seconds: int,
) -> None:
    clock = Clock()
    tables = groups_plan(
        groups={"video": {"daily": {"USD": VIDEO_PRICE}, **group}}, defaults=defaults
    )
    n = make_node(clock, parse_plan(tables), limit=limit, live=StaticLive(live))
    [busy] = await n.serve("video-long", busy=1)
    await n.advance(hours=1)
    await n.run()
    assert await n.stops_at(busy) == iso(clock() + timedelta(seconds=seconds))


async def test_a_grace_of_zero_destroys_a_busy_machine_in_the_first_pass() -> None:
    clock = Clock()
    n, _, _ = await at_the_video_limit(clock, limit={"graceSeconds": 0})
    assert kinds(await n.run()) == [Release, Release]
    assert await n.hosts() == []


async def test_a_machine_serves_again_when_the_limit_rises_in_its_grace() -> None:
    clock = Clock()
    live = StaticLive()
    n, _, busy = await at_the_video_limit(clock, live=live)
    await n.run()
    live.current["gpu.group.video.daily"] = {"USD": 9000}
    assert kinds(await n.run()) == [Resume]
    held = await n.host(busy)
    assert (held.stop_at, held.live) == (None, True)


async def test_a_limit_stops_machines_while_the_control_loop_holds_its_releases() -> None:
    clock = Clock()
    n, free, _ = await at_the_video_limit(clock)
    n.control.hold_until(clock() + timedelta(hours=1))
    result = await n.run()
    assert result.grace_until is not None
    assert kinds(result) == [Stop, Release]
    assert not (await n.host(free)).live


async def test_the_environment_limit_stops_each_group_and_keeps_the_grace() -> None:
    clock = Clock()
    n = node(clock, daily={"USD": 140})
    [chat] = await n.serve("chat")
    [video] = await n.serve("video-long", busy=1)
    await n.advance(hours=1)
    result = await n.run()
    assert kinds(result) == [StopAll]
    assert result.applied[0].hosts == (chat,)
    assert await n.stops_at(video) == iso(clock() + timedelta(seconds=600))


async def test_a_lower_gpu_limit_ends_the_free_machine_and_one_on_hold_ends_none() -> None:
    clock = Clock()
    live = StaticLive({"gpu.group.video.mode": "hold"})
    n = node(clock, live=live)
    live.current.clear()
    [free] = await n.serve("video-long")
    [busy] = await n.serve("video-long", busy=1)
    live.current["gpu.group.video.mode"] = "hold"
    assert kinds(await n.run()) == []
    live.current["gpu.group.video.max_gpus"] = 2
    assert kinds(await n.run()) == [Release]
    assert [(await n.host(h)).live for h in (free, busy)] == [False, True]


@pytest.mark.parametrize(
    ("limit", "tables", "level", "name"),
    [
        ({"maxGpus": 1}, {}, "environment", "production"),
        ({}, {"groups": {"chat": {"max-gpus": 1}}}, "group", "chat"),
        ({}, {"cards": {"small": {"max-gpus": 1}}}, "card", "small"),
        ({}, {"suppliers": {"vast": {"max-gpus": 1}}}, "supplier", "vast"),
    ],
)
async def test_each_level_alone_refuses_the_next_machine(
    limit: dict[str, Any], tables: dict[str, Any], level: str, name: str
) -> None:
    data = groups_plan(
        **{"defaults": {"suppliers": ["vast"]}, "card_sets": {"any": ["small"]}, **tables}
    )
    n = make_node(Clock(), parse_plan(data), limit=limit)
    await n.serve("chat", busy=1)
    with pytest.raises(LaunchwrightError) as info:
        await n.fleet.rent("chat")
    assert info.value.code == "gpu.limit.reached"
    context = info.value.context
    assert (context["level"], context["name"], context["limit"]) == (level, name, "max_gpus")
    assert n.supplier("vast").creates == 1


async def test_two_groups_share_the_gpu_limit_of_a_card() -> None:
    tables = groups_plan(
        cards={"small": {"max-gpus": 6}},
        groups={"chat": {"cards": ["small"]}, "video": {"cards": ["small"], "max-gpus": 9}},
        pools={"chat": {"max": 9}, "video-long": {"gpus": 1, "max": 9}},
    )
    n = make_node(Clock(), parse_plan(tables))
    await n.serve("chat", count=4, busy=1)
    await n.serve("video-long", count=2, busy=1)
    n.loads.values = {"video.long": waiting(9)}
    assert kinds(await n.run()) == []
    assert len(await n.hosts()) == 6
    pool = await n.pool("video-long")
    assert (pool["reason"], pool["text"]) == ("limit", "card small at 6 of 6 GPUs")


async def test_a_machine_with_four_gpus_fills_a_limit_of_four() -> None:
    tables = groups_plan(pools={"video-long": {"gpus": 4}}, groups={"video": {"max-gpus": 4}})
    n = make_node(Clock(), parse_plan(tables))
    await n.serve("video-long", busy=1)
    with pytest.raises(LaunchwrightError) as info:
        await n.fleet.rent("video-long")
    assert info.value.message.endswith("group video at 4 of 4 GPUs")


async def test_a_fleet_with_no_limit_rents_past_any_amount() -> None:
    clock = Clock()
    n = node(clock, groups={"video": {"daily": "none", "max-gpus": "none"}})
    await n.serve("video-long", busy=1)
    await n.advance(hours=1000)
    n.loads.values = {"video.long": waiting(8)}
    assert Rent in kinds(await n.run())
    row = await n.limit("environment", "production")
    assert (row["daily"], row["maxGpus"], row["reached"]) == (None, None, None)


async def test_none_removes_the_limit_of_the_defaults_for_one_group() -> None:
    tables = groups_plan(
        defaults={"max-gpus": 1},
        groups={"chat": {"max-gpus": "none"}, "video": {"max-gpus": 2}},
    )
    n = make_node(Clock(), parse_plan(tables))
    assert len(await n.serve("chat", count=2)) == 2


async def test_an_owned_machine_runs_on_at_the_environment_limit() -> None:
    clock = Clock()
    tables = groups_plan(
        cards={"small": {"names": {"local-docker": ["RTX 4090"]}}},
        card_sets={"any": ["small"]},
        pools={"chat": {"suppliers": ["local-docker"], "min": 1}},
    )
    n = make_node(clock, parse_plan(tables), daily={"USD": 0}, offers={"local-docker": [SMALL]})
    first = await n.run()
    assert Rent in kinds(first)
    [host] = await n.hosts()
    await n.beat(host.id)
    assert kinds(await n.run()) == [StopAll]
    assert [h.id for h in await n.hosts()] == [host.id]


async def test_the_unused_share_of_chat_stays_closed_to_video_through_the_day() -> None:
    clock = Clock()
    tables = groups_plan(
        groups={
            "chat": {"daily": {"USD": 8000}, "share-daily": {"USD": 4000}},
            "video": {"daily": {"USD": 8000}},
        }
    )
    n = make_node(clock, parse_plan(tables), daily={"USD": 10_000})

    async def money() -> tuple[int, int, int, int]:
        """The spend of chat and of video, the money kept for chat, and what is left for video."""
        await n.run()
        rows = [await n.limit("group", g) for g in ("chat", "video")]
        chat, video = (row["spent"].get("USD", 0) for row in rows)
        kept = rows[0]["kept"]["daily"]["USD"]
        return chat, video, kept, 10_000 - chat - video - kept

    assert await money() == (0, 0, 4000, 6000)
    [chat] = await n.serve("chat", busy=1)
    [video] = await n.serve("video-long", busy=1)
    await n.store.update_host(chat, price_minor=1000)
    await n.store.update_host(video, price_minor=5000)
    await n.advance(hours=1)
    assert await money() == (1000, 5000, 3000, 1000)
    await n.fleet.release(chat)
    await n.advance(minutes=12)
    assert await money() == (1000, 6000, 3000, 0)
    assert (await n.host(video)).stop_at is not None
    assert (await n.pool("video-long"))["reason"] == "share"
    await n.fleet.release(video)
    [again] = await n.serve("chat", busy=1)
    await n.store.update_host(again, price_minor=3000)
    await n.advance(hours=1)
    assert await money() == (4000, 6000, 0, 0)


async def test_a_share_of_one_gpu_leaves_three_of_four_to_the_other_group() -> None:
    tables = groups_plan(
        groups={"chat": {"share-gpus": 1}, "video": {"max-gpus": "none"}},
        pools={"video-long": {"gpus": 1, "max": 9}},
    )
    n = make_node(Clock(), parse_plan(tables), limit={"maxGpus": 4})
    n.loads.values = {"video.long": waiting(90)}
    await n.run()
    assert await n.count("video-long") == 3
    await n.run()
    assert (await n.pool("video-long"))["reason"] == "share"
    n.loads.values = {"text.chat": waiting()}
    assert await n.serve("chat")
    assert len(await n.hosts()) == 4


async def test_a_share_without_a_total_stops_nobody_and_the_state_says_so() -> None:
    n = node(Clock(), groups={"chat": {"share-daily": {"USD": 4000}, "share-gpus": 1}})
    await n.serve("video-long", busy=1)
    await n.serve("chat", busy=1)
    assert kinds(await n.run()) == []
    assert "share without a total" in (await n.state())["notes"]


async def test_a_lower_total_of_the_pass_source_cuts_the_shares_in_proportion() -> None:
    n = node(
        Clock(),
        groups={
            "chat": {"share-daily": {"USD": 3000}},
            "video": {"share-daily": {"USD": 1000}},
        },
        daily={"USD": 9000},
    )
    n.demand.next = PassValues(daily={"USD": 2000})
    await n.run()
    shares = [(await n.limit("group", g))["share"]["daily"] for g in ("chat", "video")]
    assert shares == [{"USD": 1500}, {"USD": 500}]
    assert "shares cut to the total" in (await n.state())["notes"]


async def test_a_machine_in_use_gets_the_grace_with_no_job() -> None:
    clock = Clock()
    n = node(clock, groups={"video": {"daily": {"USD": VIDEO_PRICE}}})
    [host] = await n.serve("video-long")
    await n.advance(hours=1)
    n.demand.next = PassValues(demand={"video-long": PoolDemand(in_use=(host,))})
    assert kinds(await n.run()) == [Stop]
    await n.advance(seconds=600)
    assert kinds(await n.run()) == [Release]


async def test_the_limits_hold_in_classes_that_a_project_builds_itself() -> None:
    clock = Clock()
    data = groups_plan(
        cards={"small": {"names": {"fake": ["RTX 4090"]}}},
        card_sets={"any": ["small"]},
        defaults={"suppliers": ["fake"]},
        groups={"chat": {"max-gpus": 1, "daily": {"USD": 40}}},
        pools={"chat": {"min": 2}},
    )
    del data["pools"]["video-long"]
    f = fleet(parse_plan(data), clock, drivers={"fake": {"offers": [SMALL]}})
    runner = PlacementRunner(f, StaticLoads(), f.budget, clock)
    [rented] = await runner.run_once()
    assert (len(rented.hosts), rented.error) == (1, "gpu.limit.reached")
    clock.advance(hours=1)
    assert [type(s.action) for s in await runner.run_once()] == [Release]
    assert await f.store.hosts() == []


async def test_a_stop_of_the_environment_keeps_the_destroy_cap_of_a_pass() -> None:
    clock = Clock()
    n = node(clock, daily={"USD": 80}, fleet={"maxDestroys": 1})
    await n.serve("chat", count=2)
    await n.advance(hours=1)
    [stop] = (await n.run()).applied
    assert (len(stop.hosts), stop.error) == (1, "gpu.fleet.destroy_cap")
    assert await n.count("chat") == 1
    await n.run()
    assert await n.count("chat") == 0


async def test_two_rents_at_once_never_share_the_money_of_one_first_hour() -> None:
    n = node(Clock(), groups={"video": {"daily": {"USD": VIDEO_PRICE}}})
    rents = [n.fleet.rent("video-long") for _ in range(2)]
    results = await asyncio.gather(*rents, return_exceptions=True)
    refused = [r for r in results if isinstance(r, LaunchwrightError)]
    assert [r.code for r in refused] == ["gpu.limit.reached"]
    assert await n.count("video-long") == 1


async def test_one_pass_rents_only_the_first_hours_that_a_money_limit_pays() -> None:
    n = node(Clock(), groups={"video": {"daily": {"USD": VIDEO_PRICE}}})
    n.loads.values = {"video.long": waiting(8)}
    await n.run()
    assert await n.count("video-long") == 1


async def test_a_first_hour_of_one_group_never_uses_the_share_of_another() -> None:
    n = node(
        Clock(),
        groups={"chat": {"share-daily": {"USD": 50}}},
        daily={"USD": VIDEO_PRICE + 50},
    )
    await n.serve("video-long", busy=1)
    with pytest.raises(LaunchwrightError) as info:
        await n.fleet.rent("video-long")
    assert info.value.code == "gpu.limit.reached"
    assert await n.serve("chat")


async def test_the_reserved_first_hour_stops_no_machine() -> None:
    n = node(Clock(), groups={"video": {"daily": {"USD": VIDEO_PRICE}}})
    await n.serve("video-long", busy=1)
    assert kinds(await n.run()) == []
    assert (await n.limit("group", "video"))["reached"] is None


async def test_a_machine_that_took_a_job_after_its_beat_gets_the_grace_of_its_group() -> None:
    clock = Clock()
    n, free, _ = await at_the_video_limit(clock)
    clock.advance(seconds=5)
    await n.store.update_host(free, last_work_at=clock())
    assert kinds(await n.run()) == [Stop, Stop]
    assert (await n.host(free)).live


async def test_the_environment_limit_gives_the_grace_to_a_job_after_the_last_beat() -> None:
    clock = Clock()
    n = node(clock, daily={"USD": 40})
    [chat] = await n.serve("chat")
    await n.advance(hours=1)
    clock.advance(seconds=5)
    await n.store.update_host(chat, last_work_at=clock())
    result = await n.run()
    assert (kinds(result), result.applied[0].hosts) == ([StopAll], ())
    assert (await n.host(chat)).live


async def test_a_lower_gpu_limit_ends_the_machine_without_the_newest_job_first() -> None:
    clock = Clock()
    live = StaticLive()
    n = node(clock, live=live)
    [free] = await n.serve("video-long")
    clock.advance(seconds=5)
    [working] = await n.serve("video-long")
    clock.advance(seconds=5)
    await n.store.update_host(working, last_work_at=clock())
    live.current["gpu.group.video.max_gpus"] = 2
    assert kinds(await n.run()) == [Release]
    assert [(await n.host(h)).live for h in (free, working)] == [False, True]


async def test_a_job_that_arrives_before_the_release_keeps_the_machine() -> None:
    clock = Clock()
    n = node(clock)
    [host] = await n.serve("video-long")
    clock.advance(seconds=5)
    await n.store.update_host(host, last_work_at=clock())
    step = Release(host, "video-long", "limit", at=clock())
    [done] = await n.control.runner.apply([step])
    assert (done.hosts, done.error) == ((), None)
    held = await n.host(host)
    assert (held.live, held.stop_at) == (True, clock())


@pytest.mark.parametrize(("grace", "steps"), [(60, [Release]), (3600, [])])
async def test_a_changed_grace_reaches_a_machine_that_already_stops(
    grace: int, steps: list[type]
) -> None:
    clock = Clock()
    live = StaticLive()
    n, _, busy = await at_the_video_limit(clock, live=live)
    await n.run()
    stopped = clock()
    live.current["gpu.group.video.grace_seconds"] = grace
    await n.advance(seconds=601 if grace > 600 else 60)
    assert kinds(await n.run()) == steps
    if not steps:
        assert await n.stops_at(busy) == iso(stopped + timedelta(seconds=grace))
