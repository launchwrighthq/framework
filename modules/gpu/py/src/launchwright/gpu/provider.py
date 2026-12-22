"""The dishka provider of launchwright-gpu. Needs ``QueueProvider`` and ``StorageProvider``."""

from __future__ import annotations

import logging
import sys
from collections.abc import AsyncIterator, Mapping
from dataclasses import dataclass
from typing import Any

from dishka import Scope, provide
from launchwright.db import create_engine
from launchwright.gpu_image import HttpRegistry
from launchwright.kernel import (
    BootError,
    Clock,
    EventBus,
    LaunchwrightError,
    Provider,
    Settings,
    current_boot,
)
from launchwright.queue import JobTable, QueueManager
from launchwright.storage import StorageManager

from .broker.services.broker import Broker
from .broker.services.submit import GpuCalls
from .budget.services.budget import Budget
from .cost.services.cost import CostMeter
from .fleet.services.fleet import Fleet
from .fleet.services.manager import GpuFleetManager, HostJoinManager
from .placement.services.copies import CopyHosts, CopyRules
from .placement.services.lease import JobsLease, LeaderJobsLease, LeaderPlacementLease
from .placement.services.loads import LoadSource, queue_loads
from .placement.services.passes import PassSourceBinding
from .placement.services.plan import FleetPlan, load_plan, merge_plans
from .placement.services.quarantine import QuarantineRules
from .placement.services.runner import PlacementRunner
from .placement.services.suppress import SuppressRules
from .services.boot_values import (
    check_environment,
    check_live,
    config_live,
    fleet_environment,
    live_on,
    named_fleet,
)
from .services.live import LiveSource
from .services.sql_store import SqlFleetStore
from .services.store import FleetStore, MemoryFleetStore
from .settings import GpuSettings
from .tables import GpuTables, gpu_tables

SECTION = "gpu"

log = logging.getLogger("launchwright.gpu.placement")


@dataclass(frozen=True)
class CopyHostsBinding:
    """The ``CopyHosts`` that model-copy placement uses. ``GpuModuleProvider`` binds one with
    ``hosts=None``, so the runner places no copies. A project provider that comes after it in
    the provider list binds its own ``CopyHostsBinding(MyCopyHosts(...))``."""

    hosts: CopyHosts | None = None


def fleet_plan(settings: GpuSettings) -> FleetPlan:
    """The plan of ``planFile`` with the inline ``plan`` on top of it."""
    file = load_plan(settings.plan_file) if settings.plan_file else None
    return merge_plans(file, settings.plan)


def check_driver_names(manager: GpuFleetManager, plan: FleetPlan) -> None:
    """Refuse an unknown driver name, and a local driver in a deployed environment, without
    building a driver. Raise ``kernel.driver.unknown`` with ``gpu.plan.shapes`` for a supplier."""
    policy = current_boot()
    known = type(manager).drivers
    config = manager.config
    kind = manager.kind
    for name in [config.default, *(n for n in config.drivers if n != config.default)]:
        key = f"{kind}.default" if name == config.default else f"{kind}.drivers.{name}"
        source = manager.factory_name(name)
        factory = known.get(source)
        if factory is None:
            raise BootError(
                "kernel.driver.unknown",
                f"{manager.kind} has no driver '{source}'",
                key=key,
                context={"known": sorted(known)},
            )
        local = getattr(factory, "allows_replica_local", False) is True
        if policy is not None and not policy.allows_driver(kind, source, replica_local=local):
            raise BootError(
                "kernel.driver.local",
                f"{manager.kind} selects driver '{source}', which is for local and test runs only,"
                f" in the deployed environment '{policy.env}'; choose a real driver, or add"
                f" '{manager.kind}.{source}' to kernel.allowLocalDrivers",
                key=key,
                context={"driver": source, "env": policy.env},
            )
    for supplier in plan.used_suppliers():
        if manager.factory_name(supplier) not in known:
            raise BootError(
                "kernel.driver.unknown",
                f"the plan names the supplier '{supplier}', which is no {manager.kind} driver",
                key="gpu.plan.shapes",
                context={"driver": supplier, "known": sorted(known)},
            )


def fleet_manager(manager: GpuFleetManager, plan: FleetPlan) -> GpuFleetManager:
    """``manager`` after it built every configured driver and every supplier of the plan, so a
    missing supplier key fails at the first resolve of ``Fleet`` with the driver named."""
    manager.check_drivers()
    for supplier in plan.used_suppliers():
        manager.driver(supplier)
    return manager


def quarantine_rules(settings: GpuSettings) -> QuarantineRules:
    section = settings.placement.quarantine
    return QuarantineRules(window_seconds=section.window_seconds, steps=section.steps)


@dataclass(frozen=True)
class LiveBinding:
    """The live settings of the fleet, or None for the values of the container."""

    source: LiveSource | None = None


def jobs_lease(settings: GpuSettings, queue: QueueManager) -> JobsLease | None:
    """The lease on the job table. A driver with no table, and a store of one process, need none."""
    job_table = getattr(queue.driver(), "job_table", None)
    found = job_table() if callable(job_table) else None
    if settings.store != "sql" or not isinstance(found, JobTable):
        return None
    return LeaderJobsLease(found.url, found.table)


def db_url(settings: Settings) -> str | None:
    db: Mapping[str, Any] = settings.get("db", {}) or {}
    url = db.get("url")
    return url if isinstance(url, str) and url else None


class GpuModuleProvider(Provider):
    """Provides the fleet, the broker, typed calls, placement, budget and cost at APP scope.

    Boot checks the name of every configured provider driver and of every supplier that a shape
    names, loads the plan, and checks that ``store = "sql"`` has ``db.url`` and that a fleet in it
    has an environment name (``services/boot_values.py``). It builds no
    driver: the ``fleet`` provider builds them, so a process that never resolves ``Fleet``, such
    as the broker, needs no supplier key.
    """

    name = "gpu"
    requires = ("queue", "storage")
    section = SECTION
    settings_model = GpuSettings
    scope = Scope.APP

    def boot(self, settings: Settings) -> None:
        gpu = settings.section(SECTION, GpuSettings)
        try:
            plan = fleet_plan(gpu)
            check_driver_names(GpuFleetManager(gpu.fleet), plan)
            check_environment(
                gpu, settings, rents=bool(plan.pools) and db_url(settings) is not None
            )
            check_live(gpu, settings)
        except BootError as e:
            raise BootError(e.code, e.reason, module=self.name, key=e.key, context=e.context) from e
        except LaunchwrightError as e:
            key = None
            if e.code.startswith(("gpu.plan", "gpu.group", "gpu.limit")):
                key = "gpu.planFile" if e.context.get("path") else "gpu.plan"
            elif e.code == "kernel.driver.unknown":
                key = "gpu.plan.shapes"
            raise BootError(e.code, e.message, module=self.name, key=key, context=e.context) from e
        if gpu.store == "sql" and db_url(settings) is None:
            raise BootError(
                "gpu.store.url",
                "gpu.store is sql and db.url is not set",
                module=self.name,
                key="db.url",
            )

    @provide
    def manager(self, settings: GpuSettings) -> GpuFleetManager:
        return GpuFleetManager(settings.fleet)

    @provide
    def plan(self, settings: GpuSettings) -> FleetPlan:
        return fleet_plan(settings)

    @provide
    def tables(self, settings: GpuSettings) -> GpuTables:
        names = settings.tables
        return gpu_tables(
            names.hosts,
            names.ledger,
            names.strikes,
            fleet_state=names.fleet_state,
            limit_events=names.limit_events,
        )

    @provide
    async def store(
        self, settings: GpuSettings, root: Settings, tables: GpuTables, events: EventBus
    ) -> AsyncIterator[FleetStore]:
        environment = fleet_environment(settings, root)
        if settings.store == "memory":
            yield MemoryFleetStore(events=events, environment=environment)
            return
        url = db_url(root)
        if url is None:
            raise LaunchwrightError("gpu.store.url", "gpu.store is sql and db.url is not set")
        engine = create_engine(url)
        yield SqlFleetStore(engine, tables, events=events, environment=environment)
        await engine.dispose()

    @provide
    async def live(self, settings: GpuSettings, root: Settings) -> AsyncIterator[LiveBinding]:
        """The live settings, read on a connection of their own at the start of each pass."""
        environment, url = fleet_environment(settings, root), db_url(root)
        if url is None or environment is None or not live_on(settings, root):
            yield LiveBinding()
            return
        engine = create_engine(url)
        yield LiveBinding(config_live(engine, root, environment))
        await engine.dispose()

    @provide
    def meter(self, store: FleetStore, clock: Clock) -> CostMeter:
        return CostMeter(store, clock.now)

    @provide
    def budget(self, settings: GpuSettings, meter: CostMeter, clock: Clock) -> Budget:
        return Budget(meter, settings.budget.daily, clock.now, owned=settings.budget.owned)

    @provide
    def fleet(
        self,
        manager: GpuFleetManager,
        store: FleetStore,
        plan: FleetPlan,
        settings: GpuSettings,
        meter: CostMeter,
        budget: Budget,
        clock: Clock,
        live: LiveBinding,
        root: Settings,
    ) -> Fleet:
        images = settings.images
        registry = (
            HttpRegistry(
                images.username,
                images.password,
                timeout_seconds=images.registry_timeout_seconds,
            )
            if images.resolve
            else None
        )
        return Fleet(
            fleet_manager(manager, plan),
            store,
            plan,
            named_fleet(settings, root),
            meter=meter,
            budget=budget,
            clock=clock.now,
            images=registry,
            quarantine=quarantine_rules(settings),
            join=HostJoinManager(settings.fleet.join, platform=sys.platform).driver(),
            limit=settings.limit,
            live=live.source,
        )

    @provide
    def broker(
        self,
        store: FleetStore,
        queue: QueueManager,
        storage: StorageManager,
        settings: GpuSettings,
        meter: CostMeter,
        plan: FleetPlan,
        passes: PassSourceBinding,
        clock: Clock,
    ) -> Broker:
        """The broker reads the bound ``PassSource`` at most once per placement interval."""
        return Broker(
            store,
            queue.driver(),
            settings.broker,
            storage=storage,
            meter=meter,
            clock=clock.now,
            plan=plan,
            passes=passes.source,
            pass_seconds=settings.placement.interval_seconds,
            label_prefix=settings.fleet.label_prefix,
        )

    @provide
    def calls(self, broker: Broker) -> GpuCalls:
        """Typed calls on the job table and the call objects of the broker."""
        return GpuCalls(broker.queue, broker.objects, groups=broker.call_groups)

    @provide
    def loads(self, queue: QueueManager, clock: Clock) -> LoadSource:
        return queue_loads(queue.driver(), clock)

    @provide
    def copy_hosts(self) -> CopyHostsBinding:
        return CopyHostsBinding()

    @provide
    def pass_source(self) -> PassSourceBinding:
        """No source: the plan, the cap and the broker URL of the container hold."""
        return PassSourceBinding()

    @provide
    async def placement(
        self,
        fleet: Fleet,
        loads: LoadSource,
        budget: Budget,
        settings: GpuSettings,
        copies: CopyHostsBinding,
        passes: PassSourceBinding,
        root: Settings,
        clock: Clock,
        queue: QueueManager,
        events: EventBus,
    ) -> AsyncIterator[PlacementRunner]:
        """The runner of the app. The container close gives the leases back. A pass source can give
        a plan with pools, so a runner with one needs the environment name too."""
        if passes.source is not None:
            check_environment(settings, root, rents=db_url(root) is not None)
        if fleet.plan.models and copies.hosts is None:
            log.warning(
                "the plan has models and no CopyHostsBinding names hosts: no copy is placed",
                extra={"models": sorted(fleet.plan.models)},
            )
        rules = settings.placement
        url = db_url(root) if settings.store == "sql" else None
        runner = PlacementRunner(
            fleet,
            loads,
            budget,
            copies=copies.hosts,
            copy_rules=CopyRules(
                rules.floor_mb, rules.idle_unload_seconds, rules.cheap_load_seconds
            ),
            lease=None
            if url is None
            else LeaderPlacementLease(url, fleet_environment(settings, root)),
            suppress=SuppressRules(
                rules.rent_failures, rules.rent_failure_window_seconds, rules.rent_suppress_seconds
            ),
            clock=clock.now,
            passes=passes.source,
            jobs=jobs_lease(settings, queue),
            events=events,
            queue=queue.driver(),
            interval_seconds=rules.interval_seconds,
        )
        yield runner
        await runner.close()
