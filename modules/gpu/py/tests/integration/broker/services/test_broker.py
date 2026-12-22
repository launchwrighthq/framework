"""Claim by version on the Postgres queue: a host that reports a version for a service claims
only the calls of that version, and a host with no report claims every version."""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator, Iterator
from typing import Any, cast

import psycopg
import pytest
from dishka import AsyncContainer
from launchwright.gpu import Fleet, GpuModuleProvider
from launchwright.gpu.broker import Broker, CallRequest, GpuCalls
from launchwright.gpu.broker.services import tokens
from launchwright.gpu.fleet import BROKER_TOKEN, FakeGpuProvider
from launchwright.gpu.services.store import HostRecord
from launchwright.kernel import make_container
from launchwright.queue import QueueProvider
from launchwright.queue.testing import jobs_table_sql
from launchwright.storage import StorageProvider

from ....support.fleet import BROKER, IMAGE
from ....support.state import make_host, make_resolved

SERVICE = "gpu.chat"


@pytest.fixture
def table(db_url: str) -> Iterator[str]:
    name = f"lwg_claim_{uuid.uuid4().hex[:10]}"
    with psycopg.connect(db_url, autocommit=True) as conn:
        for statement in jobs_table_sql(name):
            conn.execute(statement.encode())
    yield name
    with psycopg.connect(db_url, autocommit=True) as conn:
        conn.execute(f'DROP TABLE IF EXISTS "{name}"'.encode())


@pytest.fixture
async def container(db_url: str, table: str) -> AsyncIterator[AsyncContainer]:
    config: dict[str, Any] = {
        "db": {"url": db_url, "tables": {"queue": {"jobs": table}}},
        "queue": {"default": "postgres"},
        "storage": {"default": "fake"},
        "gpu": {
            "store": "memory",
            "fleet": {"default": "fake", "drivers": {"fake": {}}, "brokerUrl": BROKER},
            "plan": {
                "shapes": {"a100": {"vramGb": 80, "maxPriceMinor": 250, "image": IMAGE}},
                "pools": {"chat": {"shape": "a100", "services": [SERVICE]}},
            },
        },
    }
    found = make_container([QueueProvider(), StorageProvider(), GpuModuleProvider()], config)
    yield found
    await found.close()


async def rented(container: AsyncContainer) -> tuple[HostRecord, str]:
    fleet = await container.get(Fleet)
    [host] = await fleet.rent("chat")
    driver = cast(FakeGpuProvider, fleet.manager.driver("fake"))
    return host, driver.machines[host.machine_id or ""].env[BROKER_TOKEN]


async def submit(container: AsyncContainer, version: str) -> str:
    request = CallRequest(service=SERVICE, version=version, params={"text": "hi"})
    submitted = await (await container.get(GpuCalls)).submit(request)
    assert submitted.call_id is not None
    return submitted.call_id


def report(version: str | None) -> list[dict[str, Any]]:
    """The ``services`` report of a host with one ready replica of ``SERVICE``."""
    state = {"name": SERVICE, "state": "ready", "ready": 1, "live": 1, "restarts": 0}
    return [{**state, "version": version}]


def job_state(db_url: str, table: str, job_id: str) -> str:
    with psycopg.connect(db_url) as conn:
        found = conn.execute(
            f'SELECT state FROM "{table}" WHERE id = %s'.encode(), (job_id,)
        ).fetchone()
    assert found is not None
    return str(found[0])


async def test_claims_only_the_calls_of_the_version_that_the_host_reports(
    container: AsyncContainer, db_url: str, table: str
) -> None:
    broker = await container.get(Broker)
    host, token = await rented(container)
    await broker.store.update_host(host.id, service_states=report("v2"))
    old, new = await submit(container, "v1"), await submit(container, "v2")
    untyped = await broker.queue.enqueue(SERVICE, {"text": "hi"}, tenant_id=None)
    claimed = await broker.claim(token, None, 10)
    assert [c.id for c in claimed] == [new]
    assert (job_state(db_url, table, old), job_state(db_url, table, untyped)) == ("queued",) * 2
    other, other_token = await rented(container)
    await broker.store.update_host(other.id, service_states=report(None))
    assert sorted(c.id for c in await broker.claim(other_token, None, 10)) == sorted([old, untyped])


async def test_claims_the_calls_of_the_own_group_and_those_without_a_group(
    container: AsyncContainer,
) -> None:
    broker = await container.get(Broker)
    own = {"group": "video", "services": [SERVICE], "own-jobs-only": True}
    pools = {"chat": {"services": [SERVICE]}, "video-chat": own}
    broker.plan = make_resolved(pools=pools).plan
    calls = GpuCalls(broker.queue, broker.objects, groups=broker.call_groups)
    ids: dict[str | None, str | None] = {}
    for group in ("chat", "video", None):
        request = CallRequest(service=SERVICE, params={"text": str(group)})
        ids[group] = (await calls.submit(request, group=group)).call_id
    claimed: dict[str, set[str]] = {}
    for pool, group in (("video-chat", "video"), ("chat", "chat")):
        minted = tokens.mint(group)
        host = make_host(
            group, pool, group=group, services=(SERVICE,), token_digest=minted.digest
        )
        await broker.store.add_host(host)
        claimed[group] = {call.id for call in await broker.claim(minted.token, None, 10)}
    assert claimed == {"video": {ids["video"]}, "chat": {ids["chat"], ids[None]}}
