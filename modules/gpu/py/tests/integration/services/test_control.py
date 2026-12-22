"""Control processes on one Postgres: two environments, two replicas and the live settings."""

from __future__ import annotations

import asyncio
import uuid
from collections.abc import AsyncIterator, Awaitable, Callable
from typing import Any

import pytest
import sqlalchemy as sa
from launchwright.config import ConfigReader
from launchwright.db import create_engine
from launchwright.gpu import GpuTables, SqlFleetStore, gpu_tables
from launchwright.gpu.placement import LeaderJobsLease, Rent, parse_plan
from launchwright.gpu.services.live import ConfigLive, gpu_registry
from launchwright.kernel import LaunchwrightError

from ...support.config_tables import CONFIG_TABLES
from ...support.control import Node, make_node, waiting
from ...support.fleet import Clock
from ...support.groups import groups_plan

type NodeOf = Callable[..., Awaitable[Node]]


@pytest.fixture
async def tables(db_url: str) -> AsyncIterator[GpuTables]:
    found = gpu_tables(
        "lwc_hosts", "lwc_ledger", "lwc_strikes", fleet_state="lwc_state", limit_events="lwc_limits"
    )
    engine = create_engine(db_url)
    async with engine.begin() as conn:
        await conn.run_sync(found.metadata.drop_all)
        await conn.run_sync(found.metadata.create_all)
    yield found
    async with engine.begin() as conn:
        await conn.run_sync(found.metadata.drop_all)
    await engine.dispose()


@pytest.fixture
async def node_of(db_url: str, tables: GpuTables) -> AsyncIterator[NodeOf]:
    """Makes a control process with its own engine and its own lease connections."""
    nodes: list[tuple[Node, SqlFleetStore]] = []
    jobs = f"lwc_jobs_{uuid.uuid4().hex[:8]}"

    async def make(clock: Clock, environment: str = "production", **options: Any) -> Node:
        store = SqlFleetStore(create_engine(db_url), tables, environment=environment)
        lease = LeaderJobsLease(db_url, jobs)
        node = make_node(clock, store=store, environment=environment, jobs=lease, **options)
        nodes.append((node, store))
        return node

    yield make
    for node, store in nodes:
        await node.control.runner.close()
        await store.engine.dispose()


@pytest.fixture
async def config_table(db_url: str) -> AsyncIterator[str]:
    name = f"lwc_config_{uuid.uuid4().hex[:12]}"
    engine = create_engine(db_url)
    async with engine.begin() as conn:
        for table in CONFIG_TABLES:
            await conn.execute(sa.text(table.format(name=name)))
    yield name
    async with engine.begin() as conn:
        await conn.execute(sa.text(f'drop table "{name}", "{name}_audit"'))
    await engine.dispose()


async def test_two_environments_keep_their_machines_spend_and_state_apart(
    node_of: NodeOf,
) -> None:
    clock = Clock()
    accounts: dict[str, Any] = {}
    one = await node_of(clock, suppliers=accounts)
    two = await node_of(clock, "staging", suppliers=accounts, daily={"USD": 100})
    [other] = await two.serve("chat", busy=1)
    await one.serve("video-long")
    await one.advance(hours=1)
    await two.advance()
    await one.run()
    await two.run()
    assert [h.id for h in await two.hosts()] == [other]
    assert await one.hosts() == []
    assert (await one.limit("environment", "production"))["spent"] == {"USD": 100}
    assert (await two.limit("environment", "staging"))["spent"] == {"USD": 40}


async def test_the_second_environment_on_a_job_table_waits_for_the_first_to_end(
    node_of: NodeOf,
) -> None:
    clock = Clock()
    one, two = await node_of(clock), await node_of(clock, "staging")
    two.loads.values = {"text.chat": waiting()}
    assert (await one.run()).errors == ()
    blocked = await two.run()
    assert [(e.code, e.context["owner"]) for e in blocked.errors] == [
        ("gpu.jobs.owned", "production")
    ]
    assert await two.hosts() == []
    await one.control.runner.close()
    assert [type(s.action) for s in (await two.run()).applied] == [Rent]


async def test_two_processes_that_rent_at_once_never_pass_the_limit(node_of: NodeOf) -> None:
    clock = Clock()
    plan = parse_plan(groups_plan(groups={"chat": {"max-gpus": 1}}))
    nodes = [await node_of(clock, plan=plan) for _ in range(2)]
    results = await asyncio.gather(
        *(node.fleet.rent("chat") for node in nodes), return_exceptions=True
    )
    codes = [r.code for r in results if isinstance(r, LaunchwrightError)]
    assert codes == ["gpu.limit.reached"]
    assert len(await nodes[0].hosts()) == 1


async def test_a_saved_value_reaches_the_next_pass_of_its_environment_only(
    db_url: str, node_of: NodeOf, config_table: str
) -> None:
    engine = create_engine(db_url)

    def reader(environment: str) -> ConfigReader:
        return ConfigReader(
            engine,
            gpu_registry(),
            machine_id="m1",
            table=config_table,
            audit_table=f"{config_table}_audit",
            environment=environment,
        )

    try:
        nodes = [
            await node_of(Clock(), name, live=ConfigLive(reader(name), name))
            for name in ("production", "staging")
        ]
        for node in nodes:
            await node.run()
        await reader("production").set(
            "gpu.pool.chat.max", 7, "op", "test", scope="environment", scope_id="production"
        )
        for node in nodes:
            await node.run()
    finally:
        await engine.dispose()
    assert [node.fleet.plan.pools["chat"].max for node in nodes] == [7, 2]


async def test_a_pass_with_no_database_reports_it_and_rents_nothing(tables: GpuTables) -> None:
    engine = create_engine("postgresql://lw:lw@127.0.0.1:1/none")
    store = SqlFleetStore(engine, tables, environment="production")
    node = make_node(Clock(), store=store)
    node.loads.values = {"text.chat": waiting()}
    result = await node.run()
    assert {e.code for e in result.errors} == {"gpu.control.database"}
    assert node.supplier("vast").creates == 0
