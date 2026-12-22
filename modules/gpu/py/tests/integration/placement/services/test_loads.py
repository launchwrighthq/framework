"""The Postgres load source on the worker database: a SQLAlchemy-form URL and the container of a
RabbitMQ project count the same queued call."""

from __future__ import annotations

from collections.abc import Iterator
from typing import Any

import psycopg
import pytest
from launchwright.gpu import GpuModuleProvider, group_affinity
from launchwright.gpu.placement import PostgresLoads
from launchwright.gpu.placement.services.loads import LoadSource
from launchwright.kernel import make_container
from launchwright.queue import PostgresQueueDriver, QueueProvider
from launchwright.queue.testing import jobs_table_sql
from launchwright.storage import StorageProvider

JOBS = "lwg_loads_jobs"
KIND = "gpu.chat"
#: A database URL that nothing answers: an injected ``connect`` makes it unused.
NO_DATABASE = "postgresql://lw:lw@127.0.0.1:1/none"


@pytest.fixture
def queued(db_url: str) -> Iterator[str]:
    """A job table with one queued ``gpu.chat`` job."""
    with psycopg.connect(db_url, autocommit=True) as conn:
        conn.execute(f'DROP TABLE IF EXISTS "{JOBS}"'.encode())
        for statement in jobs_table_sql(JOBS):
            conn.execute(statement.encode())
    yield db_url
    with psycopg.connect(db_url, autocommit=True) as conn:
        conn.execute(f'DROP TABLE IF EXISTS "{JOBS}"'.encode())


async def enqueue_one(url: str) -> None:
    await PostgresQueueDriver({"url": url, "table": JOBS}).enqueue(KIND, {}, tenant_id=None)


async def test_counts_jobs_with_a_sqlalchemy_form_url(queued: str) -> None:
    await enqueue_one(queued)
    url = queued.replace("postgresql://", "postgresql+psycopg://", 1)
    loads = await PostgresLoads(url, JOBS).loads([KIND])
    assert (loads[KIND].queued, loads[KIND].running) == (1, 0)


async def test_counts_jobs_on_an_injected_connection(queued: str) -> None:
    opened: list[str] = []

    async def connect() -> psycopg.AsyncConnection[Any]:
        opened.append(queued)
        return await psycopg.AsyncConnection.connect(queued)

    await enqueue_one(queued)
    loads = await PostgresLoads(NO_DATABASE, JOBS, connect=connect).loads([KIND])
    assert loads[KIND].queued == 1
    assert opened == [queued]


async def test_the_container_of_a_rabbitmq_project_counts_a_queued_call(queued: str) -> None:
    await enqueue_one(queued)
    container = make_container(
        [QueueProvider(), StorageProvider(), GpuModuleProvider()],
        {
            "db": {
                "url": queued.replace("postgresql://", "postgresql+psycopg://", 1),
                "tables": {"queue": {"jobs": JOBS}},
            },
            "queue": {"default": "rabbitmq", "drivers": {"rabbitmq": {"url": "amqp://none"}}},
            "storage": {"default": "fake"},
            "gpu": {"store": "memory"},
        },
    )
    try:
        loads = await (await container.get(LoadSource)).loads([KIND])
    finally:
        await container.close()
    assert loads[KIND].queued == 1


async def test_counts_the_jobs_of_each_group_apart(queued: str) -> None:
    queue = PostgresQueueDriver({"url": queued, "table": JOBS})
    for affinity in (None, "host-1", group_affinity("video"), group_affinity("video")):
        await queue.enqueue(KIND, {}, tenant_id=None, affinity=affinity)
    load = (await PostgresLoads(queued, JOBS).loads([KIND]))[KIND]
    assert load.queued == 2
    assert {name: part.queued for name, part in load.groups.items()} == {"video": 2}
