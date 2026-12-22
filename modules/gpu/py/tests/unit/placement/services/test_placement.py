"""Placement and the daily budget."""

from __future__ import annotations

from dataclasses import replace
from datetime import timedelta
from pathlib import Path
from typing import cast

import pytest
from launchwright.gpu.budget import BudgetState
from launchwright.gpu.fleet import FakeGpuProvider, Fleet
from launchwright.gpu.placement import (
    Drain,
    PassValues,
    PlacementRunner,
    Release,
    Rent,
    ServiceLoad,
    StaticLoads,
    StopAll,
    load_plan,
    parse_plan,
    reconcile,
)
from launchwright.gpu.services.store import HostRecord
from launchwright.kernel import LaunchwrightError

from ....support.control import make_node
from ....support.control import waiting as grouped
from ....support.fleet import Clock, fleet, plan
from ....support.groups import groups_plan
from ....support.state import make_host

SERVICE = "speech.transcribe"
BASE = "0123456789ab"
OLD_BASE = "ffffffffffff"
CODE = "ba9876543210"


def waiting(queued: int, seconds: float = 60.0) -> dict[str, ServiceLoad]:
    return {SERVICE: ServiceLoad(queued=queued, oldest_queued_seconds=seconds)}


async def test_a_queued_call_rents_after_the_wait() -> None:
    clock = Clock()
    p = plan()
    assert reconcile(p, waiting(2, seconds=5), [], clock()) == []
    assert reconcile(p, waiting(2), [], clock()) == [Rent("speech", 2, "demand")]
    assert reconcile(p, waiting(9), [], clock()) == [Rent("speech", 3, "max")]


async def test_warm_and_min_hold_hosts_with_no_demand() -> None:
    clock = Clock()
    assert reconcile(plan(pool={"warm": 1}), {}, [], clock()) == [Rent("speech", 1, "warm")]
    assert reconcile(plan(pool={"min": 2}), {}, [], clock()) == [Rent("speech", 2, "min")]


async def test_an_idle_host_is_released_and_a_busy_one_is_kept() -> None:
    clock = Clock()
    f = fleet(plan(), clock)
    first, second = await f.rent("speech", count=2)
    for host in (first, second):
        await f.store.update_host(host.id, state="running", registered_at=clock())
    await f.store.update_host(second.id, busy=1)
    clock.advance(minutes=11)
    actions = reconcile(f.plan, {}, await f.store.hosts(), clock())
    assert actions == [Release(first.id, "speech", "idle")]
    clock.now -= timedelta(minutes=5)
    assert reconcile(f.plan, {}, await f.store.hosts(), clock()) == []


async def test_a_max_below_the_live_hosts_releases_a_starting_and_a_fresh_host_at_once() -> None:
    """The operator cap does not wait for ``idle_seconds`` (600 s) or the ready deadline."""
    clock = Clock()
    f = fleet(plan(), clock)
    starting, fresh = await f.rent("speech", count=2)
    await f.store.update_host(fresh.id, state="running", registered_at=clock())
    actions = reconcile(plan(pool={"max": 0}), waiting(1), await f.store.hosts(), clock())
    assert actions == [Release(starting.id, "speech", "max"), Release(fresh.id, "speech", "max")]


async def test_a_max_below_the_live_hosts_keeps_a_busy_host_and_releases_a_starting_one() -> None:
    clock = Clock()
    f = fleet(plan(), clock)
    busy, starting = await f.rent("speech", count=2)
    await f.store.update_host(busy.id, state="running", registered_at=clock(), busy=1)
    actions = reconcile(plan(pool={"max": 1}), {}, await f.store.hosts(), clock())
    assert actions == [Release(starting.id, "speech", "max")]


async def test_a_demand_drop_keeps_a_starting_host_while_the_cap_holds_it() -> None:
    clock = Clock()
    f = fleet(plan(), clock)
    await f.rent("speech")
    assert reconcile(plan(pool={"max": 1}), {}, await f.store.hosts(), clock()) == []


def test_a_service_in_two_pools_drives_the_first_pool_only() -> None:
    p = parse_plan(
        {
            "shapes": {"s": {"vram-gb": 24, "max-price-minor": 100}},
            "pools": {
                "small": {"shape": "s", "services": ["guard.image"], "max": 2},
                "big": {"shape": "s", "services": ["video.render", "guard.image"], "max": 2},
            },
        }
    )
    load = {"guard.image": ServiceLoad(queued=1, oldest_queued_seconds=99)}
    assert reconcile(p, load, [], Clock()()) == [Rent("small", 1, "demand")]


async def test_at_the_daily_cap_placement_rents_nothing_and_stops_all() -> None:
    clock = Clock()
    f = fleet(plan(), clock)
    hosts = await f.rent("speech", count=2)
    over = BudgetState(clock(), {"USD": 100}, {"USD": 100}, ("USD",))
    actions = reconcile(f.plan, waiting(5), await f.store.hosts(), clock(), over)
    assert len(actions) == 1
    assert isinstance(actions[0], StopAll)
    assert not any(isinstance(a, Rent) for a in actions)
    assert len(hosts) == len(await f.store.hosts()) == 2


async def test_the_runner_releases_every_host_when_the_budget_is_reached() -> None:
    clock = Clock()
    f = fleet(plan(), clock)
    hosts = await f.rent("speech", count=2)
    assert f.budget is not None
    f.budget.caps = {"USD": 100}
    runner = PlacementRunner(f, StaticLoads(waiting(5)), f.budget, clock)
    clock.advance(minutes=34)  # 2 hosts x 90 cents/h x 34 min = 102 cents
    state = await f.budget.check()
    assert state.stopped
    assert state.spent["USD"] == 102
    results = await runner.run_once()
    assert [type(r.action) for r in results] == [StopAll]
    assert set(results[0].hosts) == {h.id for h in hosts}
    assert await f.store.hosts() == []
    driver = cast(FakeGpuProvider, f.manager.driver("fake"))
    assert driver.machines == {}
    with pytest.raises(LaunchwrightError) as info:
        await f.rent("speech")
    assert info.value.code == "gpu.budget.over"


async def test_the_stop_lifts_on_the_next_utc_day() -> None:
    clock = Clock()
    f = fleet(plan(), clock, daily={"USD": 90})
    [host] = await f.rent("speech")
    clock.advance(hours=1)
    assert f.budget is not None
    assert (await f.budget.check()).stopped
    await f.release(host.id)
    clock.advance(days=1)
    assert not (await f.budget.check()).stopped
    assert len(await f.rent("speech")) == 1


async def test_the_runner_rents_and_reports_a_failed_action() -> None:
    clock = Clock()
    f = fleet(plan(), clock, drivers={"fake": {"offers": []}})
    results = await PlacementRunner(f, StaticLoads(waiting(1)), None, clock).run_once()
    assert [r.error for r in results] == ["gpu.fleet.no_capacity"]


def test_a_plan_file_reads_dashed_keys(tmp_path: Path) -> None:
    path = tmp_path / "fleet.toml"
    path.write_text(
        '[shapes.l40]\nvram-gb = 48\nmax-price-minor = 120\nsuppliers = ["runpod", "vast"]\n'
        '[pools.image]\nshape = "l40"\nservices = ["image.generate"]\nmax = 4\n'
        "idle-seconds = 300\n",
        encoding="utf-8",
    )
    loaded = load_plan(path)
    assert loaded.shapes["l40"].suppliers == ("runpod", "vast")
    assert loaded.pools["image"].idle_seconds == 300
    with pytest.raises(LaunchwrightError) as info:
        parse_plan({"pools": {"x": {"shape": "nope", "services": ["a.b"]}}})
    assert info.value.code == "gpu.plan.invalid"


async def running_hosts(f: Fleet, clock: Clock, *bases: str | None) -> list[HostRecord]:
    hosts = await f.rent("speech", count=len(bases))
    return [
        await f.store.update_host(
            host.id, state="running", registered_at=clock(), base=base, code=CODE, busy=1
        )
        for host, base in zip(hosts, bases, strict=True)
    ]


async def test_a_host_on_another_base_drains_and_its_replacement_rents_at_once() -> None:
    clock = Clock()
    f = fleet(plan(pool={"base": BASE, "code": CODE}), clock)
    old, _ = await running_hosts(f, clock, OLD_BASE, BASE)
    load = {SERVICE: ServiceLoad(running=2)}
    assert reconcile(f.plan, load, await f.store.hosts(), clock()) == [
        Drain(old.id, "speech", "base"),
        Rent("speech", 1, "replace"),
    ]


async def test_a_drained_host_on_another_base_is_released_when_it_holds_no_call() -> None:
    clock = Clock()
    f = fleet(plan(pool={"base": BASE}), clock)
    [old] = await running_hosts(f, clock, OLD_BASE)
    await f.store.update_host(old.id, drain=True)
    assert reconcile(f.plan, {}, await f.store.hosts(), clock()) == []
    await f.store.update_host(old.id, busy=0)
    assert reconcile(f.plan, {}, await f.store.hosts(), clock()) == [
        Release(old.id, "speech", "base")
    ]


async def test_a_host_with_no_report_or_a_pool_with_no_base_keeps_its_host() -> None:
    clock = Clock()
    f = fleet(plan(pool={"base": BASE}), clock)
    await running_hosts(f, clock, None)
    load = {SERVICE: ServiceLoad(running=1)}
    assert reconcile(f.plan, load, await f.store.hosts(), clock()) == []
    g = fleet(plan(), clock)
    await running_hosts(g, clock, OLD_BASE)
    assert reconcile(g.plan, load, await g.store.hosts(), clock()) == []


async def test_the_runner_marks_the_host_on_another_base_to_drain() -> None:
    clock = Clock()
    f = fleet(plan(pool={"base": BASE}), clock)
    [old] = await running_hosts(f, clock, OLD_BASE)
    runner = PlacementRunner(f, StaticLoads({SERVICE: ServiceLoad(running=1)}), None, clock)
    results = await runner.run_once()
    assert [(type(r.action), r.ok) for r in results] == [(Drain, True), (Rent, True)]
    drained = await f.store.get_host(old.id)
    assert drained is not None
    assert drained.drain
    assert len(await f.store.hosts()) == 2


UNTRUSTED_BASE = "abcdefabcdef"
UNTRUSTED_CODE = "fedcbafedcba"


async def test_a_host_on_the_untrusted_base_of_its_trust_level_is_not_drained() -> None:
    clock = Clock()
    variant = {"base": UNTRUSTED_BASE, "code": UNTRUSTED_CODE}
    f = fleet(plan(pool={"base": BASE, "untrusted": variant}), clock)
    trusted, untrusted = await running_hosts(f, clock, UNTRUSTED_BASE, UNTRUSTED_BASE)
    await f.store.update_host(untrusted.id, trust="untrusted")
    load = {SERVICE: ServiceLoad(running=2)}
    assert reconcile(f.plan, load, await f.store.hosts(), clock()) == [
        Drain(trusted.id, "speech", "base"),
        Rent("speech", 1, "replace"),
    ]


def test_a_pool_variant_gives_the_image_base_and_code_of_a_trust_level() -> None:
    variant = {"image": "bytecode-image", "code": UNTRUSTED_CODE}
    pool = plan(pool={"base": BASE, "code": CODE, "untrusted": variant}).pools["speech"]
    untrusted = pool.variant("untrusted")
    assert (untrusted.image, untrusted.base, untrusted.code) == (
        "bytecode-image",
        BASE,
        UNTRUSTED_CODE,
    )
    assert pool.variant("trusted") == pool
    assert untrusted.overlay_code(BASE, CODE) == UNTRUSTED_CODE
    assert pool.overlay_code(BASE, UNTRUSTED_CODE) == CODE


def test_a_pool_variant_refuses_a_base_that_is_not_a_tag_half() -> None:
    with pytest.raises(LaunchwrightError) as info:
        plan(pool={"untrusted": {"base": "not-hex"}})
    assert info.value.code == "gpu.plan.invalid"


async def test_a_free_machine_whose_card_left_the_list_is_released_and_a_busy_one_stays() -> None:
    clock = Clock()
    p = parse_plan(groups_plan(groups={"chat": {"cards": ["large"]}}))
    row = make_host("h1", registered_at=clock())
    cases = {
        "free": (row, [Release("h1", "chat", "cards")]),
        "busy": (replace(row, busy=1), []),
        "allowed": (replace(row, card="large"), []),
        "no card in the row": (replace(row, card=None), []),
    }
    for name, (held, wanted) in cases.items():
        assert reconcile(p, {}, [held], clock()) == wanted, name
    assert reconcile(p, {}, [row], clock(), owned=("vast",)) == []


async def test_a_pool_that_moves_to_another_group_replaces_its_machines() -> None:
    n = make_node(Clock())
    [old] = await n.serve("chat")
    moved = groups_plan(groups={"talk": {"cards": ["any"]}}, pools={"chat": {"group": "talk"}})
    n.demand.next = PassValues(plan=parse_plan(moved))
    n.loads.values = {"text.chat": grouped()}
    result = await n.run()
    assert Drain(old, "chat", "group") in [s.action for s in result.applied]
    assert Rent("chat", 1, "replace") in [s.action for s in result.applied]
    [new] = [h for h in await n.hosts("chat") if h.id != old]
    assert new.group == "talk"
    result = await n.run()
    assert [s.action for s in result.applied] == [Release(old, "chat", "group")]
