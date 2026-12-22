"""Boot of ``GpuModuleProvider``: a missing or bad key fails at boot with the key named."""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Any

import dishka
import pytest
from dishka import Scope, provide
from launchwright.gpu import (
    Broker,
    CopyHostsBinding,
    Fleet,
    FleetPlan,
    GpuModuleProvider,
    GpuTables,
    PlacementRunner,
    QuarantineRules,
)
from launchwright.gpu.placement import (
    Applied,
    CopyRules,
    LeaderJobsLease,
    LeaderPlacementLease,
    Load,
    MemoryLeases,
    PassSourceBinding,
    PassValues,
    PostgresLoads,
    ServiceLoad,
    StaticLoads,
    lease_name,
    parse_plan,
)
from launchwright.gpu.placement.services.loads import LoadSource
from launchwright.gpu.placement.services.operator_values import put_in_force
from launchwright.gpu.provider import LiveBinding
from launchwright.gpu.services.live import ConfigLive
from launchwright.gpu.testing import FakeCopyHosts
from launchwright.gpu_image import HttpRegistry
from launchwright.kernel import BootError, LaunchwrightError, make_container
from launchwright.queue import QueueProvider
from launchwright.storage import StorageProvider

from ..support.fleet import BROKER, IMAGE, Clock

BASE: dict[str, Any] = {"queue": {"default": "fake"}, "storage": {"default": "fake"}}


def boot(gpu: dict[str, Any], **extra: Any) -> Any:
    return make_container(
        [QueueProvider(), StorageProvider(), GpuModuleProvider()],
        {**BASE, "gpu": gpu, **extra},
        env_file=".env.local",
    )


def boot_error(gpu: dict[str, Any], **extra: Any) -> BootError:
    with pytest.raises(BootError) as info:
        boot(gpu, **extra)
    return info.value


@pytest.mark.parametrize(
    ("gpu", "key"),
    [
        ({"store": "memory", "fleet": {"default": "nope"}}, "gpu.fleet.default"),
        (
            {"store": "memory", "fleet": {"drivers": {"x": {"driver": "nope"}}}},
            "gpu.fleet.drivers.x",
        ),
        ({"store": "memory", "budget": {"daily": {"USD": "lots"}}}, "gpu.budget.daily.USD"),
        ({"store": "memory", "unknown": 1}, "gpu.unknown"),
        ({"store": "sql"}, "db.url"),
    ],
)
def test_boot_names_the_bad_key(gpu: dict[str, Any], key: str) -> None:
    error = boot_error(gpu)
    assert error.key == key
    assert error.module == "gpu"
    assert error.env_file == ".env.local"
    assert key in str(error)


def test_a_supplier_that_a_shape_names_must_be_a_known_driver() -> None:
    error = boot_error(
        {
            "store": "memory",
            "plan": {"shapes": {"a": {"vramGb": 24, "maxPriceMinor": 50, "suppliers": ["nope"]}}},
        }
    )
    assert (error.code, error.key) == ("kernel.driver.unknown", "gpu.plan.shapes")


def test_a_deployed_env_refuses_the_fake_provider_at_boot() -> None:
    kernel = {"deployedEnvs": ["production"], "allowLocalDrivers": ["queue.fake", "storage.fake"]}
    with pytest.raises(BootError) as info:
        make_container(
            [QueueProvider(), StorageProvider(), GpuModuleProvider()],
            {**BASE, "kernel": kernel, "gpu": {"store": "memory"}},
            env_file=".env.production",
            announce=False,
        )
    assert (info.value.code, info.value.module, info.value.key) == (
        "kernel.driver.local",
        "gpu",
        "gpu.fleet.default",
    )


VAST_SHAPE = {
    "store": "memory",
    "fleet": {"drivers": {"vast": {}}},
    "plan": {"shapes": {"a": {"vramGb": 24, "maxPriceMinor": 50, "suppliers": ["vast"]}}},
}


async def test_boots_and_serves_the_broker_without_a_supplier_key() -> None:
    container = boot(VAST_SHAPE)
    assert isinstance(await container.get(Broker), Broker)
    await container.close()


@pytest.mark.parametrize(
    ("gpu", "key"),
    [
        (VAST_SHAPE, "gpu.fleet.drivers.vast.apiKey"),
        (
            {"store": "memory", "plan": VAST_SHAPE["plan"]},
            "gpu.fleet.drivers.vast.apiKey",
        ),
        (
            {
                "store": "memory",
                "fleet": {"drivers": {"runpod": {"apiKey": "k", "cloudType": "x"}}},
            },
            "gpu.fleet.drivers.runpod.cloudType",
        ),
    ],
)
async def test_resolving_the_fleet_builds_each_supplier_and_names_a_missing_key(
    gpu: dict[str, Any], key: str
) -> None:
    container = boot(gpu)
    with pytest.raises(BootError) as info:
        await container.get(Fleet)
    assert info.value.key == key
    await container.close()


def test_a_bad_plan_fails_boot(tmp_path: Path) -> None:
    error = boot_error({"store": "memory", "plan": {"pools": {"p": {"shape": "x"}}}})
    assert error.key == "gpu.plan"
    assert error.code == "gpu.plan.invalid"
    missing = boot_error({"store": "memory", "planFile": str(tmp_path / "none.toml")})
    assert missing.key == "gpu.planFile"


def test_boot_needs_queue_and_storage() -> None:
    with pytest.raises(BootError) as info:
        make_container([GpuModuleProvider()], {"gpu": {"store": "memory"}})
    assert info.value.code == "kernel.provider.missing"


async def test_the_container_gives_the_services(tmp_path: Path) -> None:
    plan_file = tmp_path / "fleet.toml"
    plan_file.write_text(
        "[shapes.a100]\nvram-gb = 80\nmax-price-minor = 250\n"
        '[pools.speech]\nshape = "a100"\nservices = ["speech.transcribe"]\n',
        encoding="utf-8",
    )
    container = boot(
        {
            "store": "memory",
            "planFile": str(plan_file),
            "plan": {"pools": {"image": {"shape": "a100", "services": ["image.generate"]}}},
        }
    )
    plan = await container.get(FleetPlan)
    assert sorted(plan.pools) == ["image", "speech"]
    fleet = await container.get(Fleet)
    broker = await container.get(Broker)
    assert broker.store is fleet.store
    assert isinstance(await container.get(LoadSource), StaticLoads)
    assert isinstance(await container.get(PlacementRunner), PlacementRunner)
    await container.close()


async def test_loads_come_from_the_postgres_job_table() -> None:
    container = make_container(
        [QueueProvider(), StorageProvider(), GpuModuleProvider()],
        {
            "db": {
                "url": "postgresql://lw:lw@127.0.0.1:1/none",
                "tables": {"queue": {"jobs": "jobs"}},
            },
            "storage": {"default": "fake"},
            "gpu": {"store": "memory"},
        },
    )
    loads = await container.get(LoadSource)
    assert isinstance(loads, PostgresLoads)
    assert loads.table == "jobs"
    await container.close()


async def test_loads_come_from_the_job_table_of_the_rabbitmq_driver() -> None:
    container = make_container(
        [QueueProvider(), StorageProvider(), GpuModuleProvider()],
        {
            "db": {"url": NO_DATABASE, "tables": {"queue": {"jobs": "jobs"}}},
            "queue": {"default": "rabbitmq", "drivers": {"rabbitmq": {"url": "amqp://none"}}},
            "storage": {"default": "fake"},
            "gpu": {"store": "memory"},
        },
    )
    loads = await container.get(LoadSource)
    assert isinstance(loads, PostgresLoads)
    assert (loads.url, loads.table) == (NO_DATABASE, "jobs")
    await container.close()


async def test_another_queue_driver_gives_static_loads_and_one_warning(
    caplog: pytest.LogCaptureFixture,
) -> None:
    container = boot({"store": "memory"})
    with caplog.at_level(logging.WARNING, logger="launchwright.gpu.placement"):
        assert isinstance(await container.get(LoadSource), StaticLoads)
        await container.get(LoadSource)
    found = [r for r in caplog.records if r.getMessage().startswith("gpu.loads.static")]
    assert [getattr(r, "driver", None) for r in found] == ["fake"]
    await container.close()


class ProjectLoads(dishka.Provider):
    """A project load source in place of the job table counts."""

    scope = Scope.APP

    @provide
    def loads(self) -> LoadSource:
        return StaticLoads({"speech.transcribe": ServiceLoad(2, 1, 30)})


async def test_a_project_load_source_replaces_the_default() -> None:
    container = make_container(
        [QueueProvider(), StorageProvider(), GpuModuleProvider(), ProjectLoads()],
        {**BASE, "gpu": {"store": "memory"}},
    )
    runner = await container.get(PlacementRunner)
    assert await runner.loads.loads(["speech.transcribe"]) == {
        "speech.transcribe": ServiceLoad(2, 1, 30)
    }
    await container.close()


TRANSCRIBE = "speech.transcribe"
COPY_RULES = {"floorMb": 2048, "idleUnloadSeconds": 300, "cheapLoadSeconds": 30}


class ProjectCopies(dishka.Provider):
    """What a project binds: its ``CopyHosts`` and, in this test, a fixed load."""

    scope = Scope.APP

    @provide
    def copy_hosts(self, plan: FleetPlan) -> CopyHostsBinding:
        return CopyHostsBinding(FakeCopyHosts(plan, Clock()))

    @provide
    def loads(self) -> LoadSource:
        return StaticLoads({TRANSCRIBE: ServiceLoad(1, 0, 60)})


async def test_places_a_model_copy_with_the_copy_hosts_of_the_project(tmp_path: Path) -> None:
    plan_file = tmp_path / "fleet.toml"
    plan_file.write_text(
        f'[shapes.a100]\nvram-gb = 80\nmax-price-minor = 250\nimage = "{IMAGE}"\n'
        '[pools.speech]\nshape = "a100"\nservices = ["speech.transcribe"]\n'
        '[models."speech.transcribe"]\nvram-mb = 50000\n',
        encoding="utf-8",
    )
    container = make_container(
        [QueueProvider(), StorageProvider(), GpuModuleProvider(), ProjectCopies()],
        {
            **BASE,
            "gpu": {
                "store": "memory",
                "planFile": str(plan_file),
                "fleet": {"brokerUrl": BROKER},
                "placement": COPY_RULES,
            },
        },
    )
    runner = await container.get(PlacementRunner)
    assert runner.copy_rules == CopyRules(2048, 300.0, 30.0)
    [host] = await runner.fleet.rent("speech")
    await runner.fleet.store.update_host(host.id, state="running")
    results = await runner.run_once()
    assert results == [Applied(Load(host.id, TRANSCRIBE, "free room"), (host.id,))]
    copies = (await container.get(CopyHostsBinding)).hosts
    assert isinstance(copies, FakeCopyHosts)
    assert [c.service for c in copies.copies[host.id]] == [TRANSCRIBE]
    await container.close()


#: A database URL that nothing answers: the provider builds its clients without a connection.
NO_DATABASE = "postgresql://lw:lw@127.0.0.1:1/none"


async def test_a_sql_runner_holds_its_environment_lease_until_the_container_closes() -> None:
    container = boot({"store": "sql", "fleet": {"environment": "prod"}}, db={"url": NO_DATABASE})
    runner = await container.get(PlacementRunner)
    assert isinstance(runner.lease, LeaderPlacementLease)
    assert runner.lease.lock.name == lease_name("prod")
    leases = MemoryLeases()
    runner.lease = leases.lease("this replica", "prod")
    assert await runner.take_lease()
    await container.close()
    assert leases.holders == {}


async def test_images_resolve_gives_the_fleet_a_registry_with_the_pull_login() -> None:
    login = {"username": "puller", "password": "pull-token"}
    resolving = boot({"store": "memory", "images": {"resolve": True, **login}})
    registry = (await resolving.get(Fleet)).images
    assert isinstance(registry, HttpRegistry)
    assert {"username": registry.username, "password": registry.password} == login
    plain = boot({"store": "memory"})
    assert (await plain.get(Fleet)).images is None
    await resolving.close()
    await plain.close()


async def test_the_fleet_takes_its_quarantine_rules_from_the_placement_settings() -> None:
    rules = {"windowSeconds": 3600, "steps": [60, 120]}
    container = boot({"store": "memory", "placement": {"quarantine": rules}})
    fleet = await container.get(Fleet)
    assert fleet.quarantine == QuarantineRules(window_seconds=3600.0, steps=(60.0, 120.0))
    await container.close()


async def test_the_tables_take_the_configured_name_of_the_strike_table() -> None:
    container = boot({"store": "memory", "tables": {"strikes": "lwg_strikes"}})
    tables = await container.get(GpuTables)
    assert tables.strikes.name == "lwg_strikes"
    await container.close()


POOL_PLAN = {
    "shapes": {"a": {"vramGb": 24, "maxPriceMinor": 50}},
    "pools": {"p": {"shape": "a", "services": ["speech.transcribe"]}},
}


@pytest.mark.parametrize(
    ("gpu", "extra", "code", "key"),
    [
        ({"store": "sql", "plan": POOL_PLAN}, {}, "gpu.environment.missing", "fleet.environment"),
        (
            {"store": "sql", "fleet": {"environment": "prod"}},
            {"config": {"document": "none.json", "environment": "staging"}},
            "gpu.environment.mismatch",
            "fleet.environment",
        ),
        (
            {"store": "sql", "fleet": {"environment": "prod"}, "live": True},
            {},
            "gpu.live.config",
            "live",
        ),
        (
            {"store": "memory", "plan": {**POOL_PLAN, "groups": {"chat": {}}}},
            {},
            "gpu.group.no_cards",
            "plan",
        ),
    ],
)
def test_boot_refuses_a_fleet_with_no_clear_environment_or_group(
    gpu: dict[str, Any], extra: dict[str, Any], code: str, key: str
) -> None:
    with pytest.raises(BootError) as info:
        make_container(
            [QueueProvider(), StorageProvider(), GpuModuleProvider()],
            {**BASE, "gpu": gpu, "db": {"url": NO_DATABASE}, **extra},
        )
    assert (info.value.code, info.value.key) == (code, f"gpu.{key}")


async def test_a_run_with_no_named_fleet_takes_the_environment_of_its_env_file() -> None:
    container = boot({"store": "sql", "plan": POOL_PLAN}, db={"url": NO_DATABASE})
    fleet = await container.get(Fleet)
    assert (fleet.environment, fleet.settings.own_prefix) == ("local", "lw-local-")
    await container.close()


@pytest.mark.parametrize(("live", "reads"), [(None, True), (False, False)])
async def test_a_config_section_turns_the_live_settings_on(live: bool | None, reads: bool) -> None:
    gpu = {"store": "sql", "fleet": {"environment": "prod"}, "live": live}
    container = boot(gpu, db={"url": NO_DATABASE}, config={"document": "none.json"})
    binding = await container.get(LiveBinding)
    assert isinstance(binding.source, ConfigLive) is reads
    await container.close()


@pytest.mark.parametrize(
    ("named", "warns"), [({}, True), ({"environment": "prod"}, False)], ids=["unset", "same"]
)
async def test_boot_warns_when_the_console_saves_for_another_environment(
    named: dict[str, str], warns: bool, caplog: pytest.LogCaptureFixture
) -> None:
    gpu = {"store": "sql", "fleet": {"environment": "prod"}}
    section = {"document": "none.json", **named}
    with caplog.at_level(logging.WARNING):
        container = boot(gpu, db={"url": NO_DATABASE}, config=section)
    assert ("config.environment" in caplog.text) is warns
    await container.close()


async def test_a_sql_runner_on_a_job_table_holds_its_lease_too() -> None:
    container = make_container(
        [QueueProvider(), StorageProvider(), GpuModuleProvider()],
        {
            "db": {"url": NO_DATABASE, "tables": {"queue": {"jobs": "jobs"}}},
            "storage": {"default": "fake"},
            "gpu": {"store": "sql", "fleet": {"environment": "prod"}},
        },
    )
    jobs = (await container.get(PlacementRunner)).jobs
    assert isinstance(jobs, LeaderJobsLease)
    assert (jobs.table, jobs.lock.name) == ("jobs", "gpu.jobs.jobs")
    await container.close()


class PoolPasses(dishka.Provider):
    """A project whose whole plan comes from its pass source."""

    scope = Scope.APP

    async def values(self) -> PassValues:
        return PassValues(plan=parse_plan(POOL_PLAN))

    @provide
    def pass_source(self) -> PassSourceBinding:
        return PassSourceBinding(self)


async def test_a_plan_from_a_pass_source_needs_the_name_of_the_environment() -> None:
    passes = PoolPasses()
    container = make_container(
        [QueueProvider(), StorageProvider(), GpuModuleProvider(), passes],
        {**BASE, "gpu": {"store": "sql"}, "db": {"url": NO_DATABASE}},
    )
    with pytest.raises(BootError) as info:
        await container.get(PlacementRunner)
    assert (info.value.code, info.value.key) == (
        "gpu.environment.missing",
        "gpu.fleet.environment",
    )
    with pytest.raises(LaunchwrightError) as refused:
        await put_in_force(await container.get(Fleet), passes)
    assert refused.value.code == "gpu.environment.missing"
    await container.close()
