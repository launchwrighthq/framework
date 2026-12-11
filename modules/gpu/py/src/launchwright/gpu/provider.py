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
from launchwright.queue import QueueManager
from launchwright.storage import StorageManager

from .broker.services.broker import Broker
from .broker.services.submit import GpuCalls
from .budget.services.budget import Budget
from .cost.services.cost import CostMeter
from .fleet.services.fleet import Fleet
from .fleet.services.manager import GpuFleetManager, HostJoinManager
from .placement.services.copies import CopyHosts, CopyRules
from .placement.services.lease import LeaderPlacementLease
from .placement.services.loads import LoadSource, queue_loads
from .placement.services.passes import PassSourceBinding
from .placement.services.plan import FleetPlan, load_plan, parse_plan
from .placement.services.quarantine import QuarantineRules
from .placement.services.runner import PlacementRunner
from .placement.services.suppress import SuppressRules
from .services.sql_store import SqlFleetStore
from .services.store import FleetStore, MemoryFleetStore
from .settings import GpuSettings
from .tables import GpuTables, gpu_tables

SECTION = "gpu"
PLAN_TABLES = ("shapes", "pools", "models")

log = logging.getLogger("launchwright.gpu.placement")


@dataclass(frozen=True)
class CopyHostsBinding:
    """The ``CopyHosts`` that model-copy placement uses. ``GpuModuleProvider`` binds one with
    ``hosts=None``, so the runner places no copies. A project provider that comes after it in
    the provider list binds its own ``CopyHostsBinding(MyCopyHosts(...))``."""

    hosts: CopyHosts | None = None


def fleet_plan(settings: GpuSettings) -> FleetPlan:
    """The plan of ``planFile`` with the inline ``plan`` on top of it."""
    base: dict[str, Any] = {key: {} for key in PLAN_TABLES}
    if settings.plan_file:
        loaded = load_plan(settings.plan_file)
        for key in PLAN_TABLES:
            table: Mapping[str, Any] = getattr(loaded, key)
            base[key] = {k: v.model_dump() for k, v in table.items()}
    for key in PLAN_TABLES:
        inline = settings.plan.get(key) or {}
        if isinstance(inline, Mapping):
            base[key] = {**base[key], **inline}
    return parse_plan(base, source="gpu.plan")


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
    for shape in plan.shapes.values():
        for supplier in shape.suppliers:
            if manager.factory_name(supplier) not in known:
                raise BootError(
                    "kernel.driver.unknown",
                    f"a shape names the supplier '{supplier}', which is no {manager.kind} driver",
                    key="gpu.plan.shapes",
                    context={"driver": supplier, "known": sorted(known)},
                )


def fleet_manager(manager: GpuFleetManager, plan: FleetPlan) -> GpuFleetManager:
    """``manager`` after it built every configured driver and every shape supplier, so a
    missing supplier key fails at the first resolve of ``Fleet`` with the driver named."""
    manager.check_drivers()
    for shape in plan.shapes.values():
        for supplier in shape.suppliers:
            manager.driver(supplier)
    return manager


def quarantine_rules(settings: GpuSettings) -> QuarantineRules:
    section = settings.placement.quarantine
    return QuarantineRules(window_seconds=section.window_seconds, steps=section.steps)


def db_url(settings: Settings) -> str | None:
    db: Mapping[str, Any] = settings.get("db", {}) or {}
    url = db.get("url")
    return url if isinstance(url, str) and url else None


class GpuModuleProvider(Provider):
    """Provides the fleet, the broker, typed calls, placement, budget and cost at APP scope.

    Boot checks the name of every configured provider driver and of every supplier that a shape
    names, loads the plan, and checks that ``store = "sql"`` has ``db.url``. It builds no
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
            check_driver_names(GpuFleetManager(gpu.fleet), fleet_plan(gpu))
        except BootError as e:
            raise BootError(e.code, e.reason, module=self.name, key=e.key, context=e.context) from e
        except LaunchwrightError as e:
            key = None
            if e.code.startswith("gpu.plan"):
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
        return gpu_tables(settings.tables.hosts, settings.tables.ledger, settings.tables.strikes)

    @provide
    async def store(
        self, settings: GpuSettings, root: Settings, tables: GpuTables, events: EventBus
    ) -> AsyncIterator[FleetStore]:
        if settings.store == "memory":
            yield MemoryFleetStore(events=events)
            return
        url = db_url(root)
        if url is None:
            raise LaunchwrightError("gpu.store.url", "gpu.store is sql and db.url is not set")
        engine = create_engine(url)
        yield SqlFleetStore(engine, tables, events=events)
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
            settings.fleet,
            meter=meter,
            budget=budget,
            clock=clock.now,
            images=registry,
            quarantine=quarantine_rules(settings),
            join=HostJoinManager(settings.fleet.join, platform=sys.platform).driver(),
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
        )

    @provide
    def calls(self, broker: Broker) -> GpuCalls:
        """Typed calls on the job table and the call objects of the broker."""
        return GpuCalls(broker.queue, broker.objects)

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
    ) -> AsyncIterator[PlacementRunner]:
        """The runner of the app. The container close gives the owner lease back."""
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
            lease=None if url is None else LeaderPlacementLease(url, settings.fleet.environment),
            suppress=SuppressRules(
                rules.rent_failures, rules.rent_failure_window_seconds, rules.rent_suppress_seconds
            ),
            clock=clock.now,
            passes=passes.source,
        )
        yield runner
        await runner.close()
