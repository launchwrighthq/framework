"""Two environments on one database, one supplier account and one job table."""

from __future__ import annotations

from dataclasses import replace
from datetime import timedelta
from typing import Any

import pytest
from launchwright.gpu.fleet import other_machines
from launchwright.gpu.placement import MemoryLeases, parse_plan
from launchwright.gpu.services.live import StaticLive
from launchwright.gpu.services.store import HostRecord, MemoryFleetStore
from launchwright.kernel import LaunchwrightError

from ...support.control import Node, make_node, waiting
from ...support.environments import host
from ...support.fleet import Clock
from ...support.groups import groups_plan

JOBS = "queue_jobs"


def pair(clock: Clock, **options: Any) -> tuple[Node, Node]:
    """The environments ``production`` and ``staging``. ``staging`` has a daily limit of its own."""
    first, accounts = MemoryFleetStore(environment="production"), dict[str, Any]()
    second = MemoryFleetStore(environment="staging", shared=first)
    return (
        make_node(clock, store=first, suppliers=accounts, **options),
        make_node(
            clock,
            store=second,
            suppliers=accounts,
            environment="staging",
            daily={"USD": 100},
            **options,
        ),
    )


async def test_the_planner_and_the_watchdog_leave_the_machines_of_the_other_environment() -> None:
    clock = Clock()
    one, two = pair(clock)
    [mine] = await one.serve("chat")
    [other] = await two.serve("chat")
    clock.advance(hours=2)
    await two.beat(other, busy=1)
    result = await one.run()
    assert [step.hosts for step in result.applied] == [(mine,)]
    assert (await two.host(other)).live
    await two.run()
    clock.advance(hours=2)
    assert (await one.run()).silent == []
    assert [h.id for h in (await two.run()).silent] == [other]


async def test_the_spend_of_one_environment_never_counts_in_the_other() -> None:
    clock = Clock()
    one, two = pair(clock)
    await one.serve("video-long", busy=1)
    await one.advance(hours=1)
    await two.run()
    row = await two.limit("environment", "staging")
    assert (row["spent"].get("USD", 0), row["gpus"], row["reached"]) == (0, 0, None)
    assert await two.serve("chat")
    await one.run()
    assert (await one.limit("environment", "production"))["spent"] == {"USD": 100}


async def test_the_state_and_a_stop_of_one_environment_name_its_own_machines_only() -> None:
    one, two = pair(Clock())
    [mine] = await one.serve("chat")
    [other] = await two.serve("chat")
    await one.run()
    await two.run()
    assert [h["id"] for h in (await one.state())["hosts"]] == [mine]
    assert [h.id for h in await one.fleet.status()] == [mine]
    assert [h.id for h in await one.fleet.down()] == [mine]
    assert (await two.host(other)).live


async def test_a_second_environment_on_one_job_table_rents_nothing_and_names_the_owner() -> None:
    clock, leases = Clock(), MemoryLeases()
    first = MemoryFleetStore(environment="production")
    second = MemoryFleetStore(environment="staging", shared=first)
    one = make_node(clock, store=first, jobs=leases.jobs("one", JOBS))
    two = make_node(clock, store=second, environment="staging", jobs=leases.jobs("two", JOBS))
    for n in (one, two):
        n.loads.values = {"text.chat": waiting()}
    assert (await one.run()).errors == ()
    blocked = await two.run()
    assert [e.code for e in blocked.errors] == ["gpu.jobs.owned"]
    assert blocked.errors[0].context["owner"] == "production"
    assert await two.hosts() == []
    assert any("production" in line for line in (await two.state())["notes"])
    await one.control.runner.close()
    assert (await two.run()).errors == ()
    assert await two.count("chat") == 1


async def test_a_second_replica_waits_for_the_job_table_with_no_error() -> None:
    clock, leases = Clock(), MemoryLeases()
    first = MemoryFleetStore(environment="production")
    again = MemoryFleetStore(environment="production", shared=first)
    one = make_node(clock, store=first, jobs=leases.jobs("one", JOBS))
    two = make_node(clock, store=again, jobs=leases.jobs("two", JOBS))
    await one.run()
    two.loads.values = {"text.chat": waiting()}
    result = await two.run()
    assert (result.errors, result.applied) == ((), [])


def old_row(host_id: str, label: str) -> HostRecord:
    """A row of before the environments, on the pool ``chat``."""
    tail = host_id.rjust(12, "0")
    return replace(host(host_id), label=f"{label}chat-{tail}", pool="chat", services=("text.chat",))


@pytest.mark.parametrize(
    ("places_jobs", "claimed"), [(True, ["a", "c"]), (False, ["a"])], ids=["owner", "other"]
)
async def test_claims_the_old_rows_of_its_own_label(places_jobs: bool, claimed: list[str]) -> None:
    clock, leases = Clock(), MemoryLeases()
    old = MemoryFleetStore()
    for host_id, label in (("a", "lw-production-"), ("b", "lw-staging-"), ("c", "lw-")):
        await old.add_host(
            replace(old_row(host_id, label), last_beat_at=clock() - timedelta(seconds=5))
        )
    if not places_jobs:
        assert await leases.jobs("staging", JOBS).acquire()
    store = MemoryFleetStore(environment="production", shared=old)
    n = make_node(clock, store=store, jobs=leases.jobs("production", JOBS))
    await n.run()
    found = await n.hosts()
    assert sorted(h.id for h in found) == claimed
    assert {h.group for h in found} == {"chat"}
    assert (await n.state())["unclaimedRows"] == 3 - len(claimed)


async def test_refuses_a_store_of_another_environment() -> None:
    with pytest.raises(LaunchwrightError) as info:
        make_node(Clock(), store=MemoryFleetStore(environment="staging"))
    assert info.value.code == "gpu.environment.mismatch"


async def test_a_bench_machine_lives_through_the_passes_of_a_pool_with_max_zero() -> None:
    clock = Clock()
    plan = parse_plan(groups_plan(pools={"chat": {"max": 0}}, groups={"chat": {"max-gpus": 1}}))
    n = make_node(clock, plan)
    [bench] = await n.fleet.rent("chat", purpose="bench")
    for _ in range(10):
        clock.advance(minutes=10)
        await n.beat(bench.id)
        assert (await n.run()).applied == []
    assert (await n.host(bench.id)).live
    assert (await n.limit("group", "chat"))["gpus"] == 1
    with pytest.raises(LaunchwrightError) as info:
        await n.fleet.rent("chat", purpose="bench")
    assert info.value.code == "gpu.limit.reached"


async def test_lists_the_machines_of_another_environment_on_the_account() -> None:
    one, two = pair(Clock())
    await one.serve("chat")
    [other] = await two.serve("chat")
    assert [m.label for m in await other_machines(one.fleet)] == [(await two.host(other)).label]


ORPHAN = "lw-production-chat-00000000000f"


async def test_destroys_an_orphan_at_a_supplier_that_a_live_setting_removed() -> None:
    clock = Clock()
    live = StaticLive({"gpu.defaults.suppliers": ["runpod"]})
    n = make_node(clock, live=live)
    await n.run()
    assert n.fleet.supplier_names() == ["runpod"]
    orphan = n.supplier("vast").place(ORPHAN)
    other = n.supplier("vast").place("lw-staging-chat-00000000000e")
    assert [m.id for m in await other_machines(n.fleet)] == [other]
    assert (await n.run()).reaped == []
    clock.advance(seconds=n.fleet.settings.orphan_grace_seconds)
    assert (await n.run()).reaped == [orphan]


async def test_one_supplier_that_is_down_never_stops_the_reaper_of_the_others(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    clock = Clock()
    n = make_node(clock)

    def down(prefix: str) -> list[Any]:
        raise LaunchwrightError("gpu.provider.timeout", "no answer")

    monkeypatch.setattr(n.supplier("runpod"), "list", down)
    dead = n.supplier("vast").place(ORPHAN, state="dead")
    [silent] = await n.fleet.rent("chat")
    clock.advance(hours=2)
    result = await n.run()
    assert [e.code for e in result.errors] == ["gpu.provider.timeout"]
    assert dead in n.supplier("vast").destroyed
    assert [h.id for h in result.silent] == [silent.id]


async def upgraded(clock: Clock, label: str = "lw-production-", **options: Any) -> tuple[Node, str]:
    """A node of ``production`` on a database with one serving row of before the environments."""
    old = MemoryFleetStore()
    n = make_node(clock, store=MemoryFleetStore(environment="production", shared=old), **options)
    row = old_row("a", label)
    machine = n.supplier("vast").place(row.label)
    at = clock()
    await old.add_host(
        replace(row, machine_id=machine, state="running", registered_at=at, last_beat_at=at)
    )
    return n, machine


async def test_a_pass_that_fails_before_the_claim_reaps_no_machine_of_an_old_row() -> None:
    clock = Clock()
    n, machine = await upgraded(clock)
    n.demand.error = LaunchwrightError("app.passes.read", "the settings table is gone")
    for _ in range(3):
        assert (await n.run()).reaped == []
        clock.advance(seconds=n.fleet.settings.orphan_grace_seconds)
    assert machine in n.supplier("vast").machines


async def test_an_operator_reap_leaves_the_machines_of_the_old_rows() -> None:
    clock = Clock()
    n, machine = await upgraded(clock)
    assert await n.fleet.reap() == []
    clock.advance(seconds=n.fleet.settings.orphan_grace_seconds)
    assert await n.fleet.reap() == []
    assert machine in n.supplier("vast").machines


async def test_status_and_down_see_an_own_row_before_the_first_pass() -> None:
    n, machine = await upgraded(Clock())
    assert [h.id for h in await n.fleet.status()] == ["a"]
    assert [h.id for h in await n.fleet.down()] == ["a"]
    assert n.supplier("vast").destroyed == [machine]


async def test_release_claims_an_own_row_and_ends_its_machine() -> None:
    n, machine = await upgraded(Clock())
    released = await n.fleet.release("a")
    assert (released.state, released.environment) == ("released", "production")
    assert n.supplier("vast").destroyed == [machine]


async def test_release_refuses_an_old_row_of_another_environment() -> None:
    n, machine = await upgraded(Clock(), label="lw-staging-")
    assert await n.fleet.status() == []
    with pytest.raises(LaunchwrightError) as info:
        await n.fleet.release("a")
    assert info.value.code == "gpu.host.unknown"
    assert machine in n.supplier("vast").machines


async def test_a_rent_before_the_first_pass_counts_the_old_rows_under_the_limits() -> None:
    n, _ = await upgraded(Clock(), limit={"maxGpus": 1})
    with pytest.raises(LaunchwrightError) as info:
        await n.fleet.rent("chat")
    assert info.value.code == "gpu.limit.reached"


@pytest.mark.parametrize("label", ["lw-production-", "lw-"])
async def test_the_first_pass_after_the_upgrade_opens_the_grace_of_an_old_beat(label: str) -> None:
    clock = Clock()
    n, machine = await upgraded(clock, label, placement={"resumeGraceSeconds": 900})
    clock.advance(hours=1)
    result = await n.run()
    assert result.grace_until is not None
    assert (result.silent, result.applied) == ([], [])
    assert machine in n.supplier("vast").machines
