"""One environment with its control loop: the real fleet, runner and control on fake suppliers."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any, cast

from launchwright.gpu import FleetStore, GpuSettings
from launchwright.gpu.budget import Budget
from launchwright.gpu.cost import CostMeter
from launchwright.gpu.fleet import FakeGpuProvider, Fleet, GpuFleetManager
from launchwright.gpu.placement import (
    FleetPlan,
    JobsLease,
    PassValues,
    PlacementLease,
    PlacementRunner,
    ServiceLoad,
    StaticLoads,
    parse_plan,
)
from launchwright.gpu.services.control import ControlPass, FleetControl
from launchwright.gpu.services.live import LiveSource
from launchwright.gpu.services.store import HostRecord, MemoryFleetStore
from launchwright.kernel import EventBus, LaunchwrightError
from launchwright.queue import QueueDriver

from .fleet import BROKER, Clock
from .groups import groups_plan

#: The offers of each fake supplier, by the card names of ``groups.PLAN``.
OFFERS: Mapping[str, Sequence[Mapping[str, Any]]] = {
    "vast": (
        {"priceMinor": 40, "gpuName": "RTX 4090", "vramGb": 24},
        {"priceMinor": 100, "gpuName": "A100 SXM4", "vramGb": 80},
    ),
    "runpod": (
        {"priceMinor": 50, "gpuName": "NVIDIA GeForce RTX 4090", "vramGb": 24},
        {"priceMinor": 150, "gpuName": "NVIDIA A100 80GB PCIe", "vramGb": 80},
    ),
}


class Demand:
    """A pass source that a test sets. ``error`` makes each read fail."""

    def __init__(self) -> None:
        self.next = PassValues()
        self.error: LaunchwrightError | None = None

    async def values(self) -> PassValues:
        if self.error is not None:
            raise self.error
        return self.next


def waiting(queued: int = 1, **groups: int) -> ServiceLoad:
    """``queued`` jobs with no group and some of each group, all queued for one hour."""
    grouped = {f"{name}": ServiceLoad(count, 0, 3600.0) for name, count in groups.items()}
    return ServiceLoad(queued, 0, 3600.0 if queued else None, groups=grouped)


@dataclass
class Node:
    """One control process of one environment."""

    clock: Clock
    fleet: Fleet
    control: FleetControl
    loads: StaticLoads
    demand: Demand
    store: FleetStore

    async def run(self) -> ControlPass:
        return await self.control.run_pass()

    async def hosts(self, pool: str | None = None) -> list[HostRecord]:
        return [h for h in await self.store.hosts() if pool in (None, h.pool)]

    async def count(self, pool: str) -> int:
        return len(await self.hosts(pool))

    async def serve(self, pool: str, *, busy: int = 0, count: int = 1) -> list[str]:
        """Rent hosts of ``pool`` and let them serve, each with ``busy`` jobs."""
        rented = await self.fleet.rent(pool, count=count)
        for host in rented:
            await self.beat(host.id, busy=busy)
        return [host.id for host in rented]

    async def beat(self, host_id: str, *, busy: int = 0) -> None:
        now = self.clock()
        await self.store.update_host(
            host_id,
            state="running",
            registered_at=now,
            ready_at=now,
            last_beat_at=now,
            last_work_at=now,
            busy=busy,
        )

    async def advance(self, **delta: float) -> None:
        """Move the clock. Each host that serves still beats, so the watchdog leaves it."""
        self.clock.advance(**delta)
        for host in await self.store.hosts():
            if host.state == "running":
                await self.store.update_host(host.id, last_beat_at=self.clock())

    async def host(self, host_id: str) -> HostRecord:
        found = await self.store.get_host(host_id)
        assert found is not None
        return found

    async def state(self) -> dict[str, Any]:
        row = await self.store.read_state()
        assert row is not None
        return row.state

    async def stops_at(self, host_id: str) -> str | None:
        """The end of the grace of a host, as the state of the last pass shows it."""
        [found] = [h for h in (await self.state())["hosts"] if h["id"] == host_id]
        return cast("str | None", found["stopAt"])

    async def pool(self, name: str) -> dict[str, Any]:
        [found] = [p for p in (await self.state())["pools"] if p["name"] == name]
        return cast(dict[str, Any], found)

    async def limit(self, level: str, name: str) -> dict[str, Any]:
        rows = (await self.state())["limits"]
        [found] = [r for r in rows if (r["level"], r["name"]) == (level, name)]
        return cast(dict[str, Any], found)

    def supplier(self, name: str) -> FakeGpuProvider:
        return cast(FakeGpuProvider, self.fleet.manager.driver(name))


@dataclass
class Options:
    """What a test changes in one node. ``limit`` is the section ``gpu.limit``."""

    environment: str | None = "production"
    store: FleetStore | None = None
    limit: Mapping[str, Any] = field(default_factory=dict)
    daily: Mapping[str, int] = field(default_factory=dict)
    offers: Mapping[str, Sequence[Mapping[str, Any]]] = field(default_factory=dict)
    fleet: Mapping[str, Any] = field(default_factory=dict)
    watchdog: Mapping[str, Any] = field(default_factory=dict)
    placement: Mapping[str, Any] = field(default_factory=dict)
    live: LiveSource | None = None
    lease: PlacementLease | None = None
    jobs: JobsLease | None = None
    queue: QueueDriver | None = None
    events: EventBus | None = None


def make_node(
    clock: Clock,
    plan: FleetPlan | None = None,
    *,
    suppliers: dict[str, Any] | None = None,
    **options: Any,
) -> Node:
    """A node on ``plan``, by default the plan of ``groups.PLAN``. Two nodes with the same
    ``suppliers`` share the machines of the supplier accounts."""
    given = Options(**options)
    offers = {**OFFERS, **given.offers}
    drivers = {name: {"offers": [dict(o) for o in rows]} for name, rows in offers.items()}
    settings = GpuSettings.model_validate(
        {
            "store": "memory",
            "fleet": {
                "default": "fake",
                "drivers": {"fake": {}, **drivers},
                "brokerUrl": BROKER,
                "environment": given.environment,
                **given.fleet,
            },
            "budget": {"daily": dict(given.daily)},
            "limit": dict(given.limit),
            "watchdog": dict(given.watchdog),
            "placement": dict(given.placement),
        }
    )
    accounts: dict[str, Any] = {} if suppliers is None else suppliers
    manager = GpuFleetManager(settings.fleet)
    for name in drivers:
        manager.extend(name, lambda cfg, name=name: accounts.setdefault(name, FakeGpuProvider(cfg)))
    store = given.store or MemoryFleetStore(environment=given.environment)
    meter = CostMeter(store, clock)
    budget = Budget(meter, settings.budget.daily, clock, owned=settings.budget.owned)
    fleet = Fleet(
        manager,
        store,
        plan or parse_plan(groups_plan()),
        settings.fleet,
        meter=meter,
        budget=budget,
        clock=clock,
        limit=settings.limit,
        live=given.live,
    )
    loads, demand = StaticLoads(), Demand()
    runner = PlacementRunner(
        fleet,
        loads,
        budget,
        clock,
        lease=given.lease,
        passes=demand,
        jobs=given.jobs,
        events=given.events,
        queue=given.queue,
    )
    return Node(clock, fleet, FleetControl(runner, settings), loads, demand, store)
