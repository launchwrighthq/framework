"""The limits of settings ``queue`` on the drivers that the manager builds, on the worker database
of lw test."""

from __future__ import annotations

from collections.abc import Iterator
from typing import Any

import pytest
from launchwright.queue import PostgresQueueDriver, QueueManager

from ...support.queue_tables import QueueTables, queue_tables

#: A JSON result above the 64 KB default of ``queue.resultMaxBytes``.
LARGE = {"text": "x" * 100_000}


@pytest.fixture
def tables(db_url: str) -> Iterator[QueueTables]:
    with queue_tables(db_url) as found:
        yield found


def broker_config(tables: QueueTables, url: str) -> dict[str, Any]:
    """A broker driver on the job rows of ``tables``. ``pollOnly`` sends no wake for kind
    ``big.*``, so the broker at ``url`` is never called."""
    return {
        "url": url,
        "dbUrl": tables.url,
        "table": tables.jobs,
        "inboundTable": tables.inbound,
        "effectsTable": tables.effects,
        "pollOnly": ["big.*"],
    }


@pytest.mark.parametrize(
    ("name", "url"),
    [("rabbitmq", "amqp://127.0.0.1:1/"), ("bullmq", "redis://127.0.0.1:1/0")],
)
async def test_gives_the_result_and_page_limits_to_each_broker_driver(
    tables: QueueTables, name: str, url: str
) -> None:
    settings = {
        "default": name,
        "drivers": {name: broker_config(tables, url)},
        "resultMaxBytes": 200_000,
        "effects": {"pageMax": 1_000},
    }
    manager = QueueManager(settings)
    driver = manager.driver()
    assert isinstance(driver, PostgresQueueDriver)
    job_id = await driver.enqueue("big.result", {}, tenant_id=None)
    [claimed] = await driver.claim(["big.result"], "w1", 30_000, 1)
    await driver.complete(claimed.id, "w1", LARGE)
    page = await manager.effects().page(limit=1_000)
    row = await driver.state(job_id)
    assert row is not None
    assert (claimed.id, row["state"], page.total) == (job_id, "succeeded", 0)
