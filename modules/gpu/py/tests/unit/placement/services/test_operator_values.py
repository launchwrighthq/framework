"""What an operator command reads beside a control process."""

from __future__ import annotations

from launchwright.gpu.placement import PassValues
from launchwright.gpu.placement.services.operator_values import operator_view, put_in_force
from launchwright.gpu.services.live import StaticLive
from launchwright.gpu.services.store import MemoryFleetStore

from ....support.control import make_node
from ....support.fleet import Clock

INTERVAL = 30.0


async def test_a_command_takes_the_daily_limit_that_the_pass_source_gave_the_control_process() -> (
    None
):
    clock, store = Clock(), MemoryFleetStore(environment="production")
    control = make_node(clock, store=store, daily={"USD": 9000})
    command = make_node(clock, store=store, daily={"USD": 9000})
    control.demand.next = PassValues(daily={"USD": 100})
    await control.run()
    await put_in_force(command.fleet)
    assert command.fleet.budget is not None
    assert command.fleet.budget.caps == {"USD": 100}


async def test_a_command_keeps_its_file_limit_when_the_state_is_old() -> None:
    clock, store = Clock(), MemoryFleetStore(environment="production")
    control = make_node(clock, store=store, daily={"USD": 100})
    command = make_node(clock, store=store, daily={"USD": 9000})
    await control.run()
    clock.advance(seconds=3 * INTERVAL + 1)
    await put_in_force(command.fleet)
    assert command.fleet.budget is not None
    assert command.fleet.budget.caps == {"USD": 9000}
    view = await operator_view(command.fleet, INTERVAL)
    assert (view.fresh, view.reported) == (False, clock.now.replace(hour=8, minute=0, second=0))
    assert view.state["limits"][0]["daily"] == {"USD": 9000}


async def test_a_command_reads_the_values_of_its_own_pass_source() -> None:
    node = make_node(Clock(), daily={"USD": 9000})
    node.demand.next = PassValues(daily={"USD": 100})
    await put_in_force(node.fleet, node.demand)
    view = await operator_view(node.fleet, INTERVAL)
    assert view.state["limits"][0]["daily"] == {"USD": 100}


async def test_names_the_live_changes_that_the_last_pass_did_not_have() -> None:
    clock, store = Clock(), MemoryFleetStore(environment="production")
    live = StaticLive({"gpu.pool.chat.max": 7, "gpu.group.chat.mode": "hold"})
    node = make_node(clock, store=store, live=live)
    await node.run()
    assert (await operator_view(node.fleet, INTERVAL)).pending == ()
    live.current = {"gpu.pool.chat.max": 3, "gpu.group.gone.mode": "stop"}
    await put_in_force(node.fleet)
    view = await operator_view(node.fleet, INTERVAL)
    assert view.pending == ("gpu.pool.chat.max = 3", "gpu.group.chat.mode removed")
