"""``bind_queue`` on the connection of the ``sync_db`` fixture: a job runs in the rolled-back
transaction of the test."""

from __future__ import annotations

import uuid
from collections.abc import Callable, Iterator
from typing import Any

import psycopg
import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.queue import (
    SyncJobContext,
    SyncWorker,
    SyncWorkerOptions,
    enqueue_sync,
    job,
)
from launchwright.queue.testing import bind_queue
from sqlalchemy import orm

from ...support.queue_tables import QueueTables, queue_tables

type Sessions = Callable[[], orm.Session]


@pytest.fixture(scope="module")
def tables(db_url: str) -> Iterator[QueueTables]:
    with queue_tables(db_url) as found:
        yield found


def config(tables: QueueTables) -> dict[str, str]:
    return {"table": tables.jobs, "inboundTable": tables.inbound, "effectsTable": tables.effects}


def committed(tables: QueueTables, table: str, column: str, value: str) -> int:
    """The count of committed rows of ``table`` whose ``column`` is ``value``."""
    with psycopg.connect(tables.url) as conn:
        query = f'SELECT count(*) FROM "{table}" WHERE {column} = %s'.encode()
        found = conn.execute(query, (value,)).fetchone()
    return 0 if found is None else int(found[0])


def test_runs_a_job_and_confirms_its_effect_in_the_test_transaction(
    tables: QueueTables, sync_db: Sessions
) -> None:
    kind, key = f"bind.k{uuid.uuid4().hex[:10]}", f"k-{uuid.uuid4().hex[:8]}"

    @job(kind)
    def send(p: dict[str, Any], ctx: SyncJobContext) -> Any:
        return ctx.effect("bind.send", p["key"], lambda k: {"sent": k})

    session = sync_db()
    job_id = enqueue_sync(session, kind, {"key": key}, table=tables.jobs)
    bound = bind_queue(session, config=config(tables))
    worker = bound.sync_worker([send])
    try:
        claimed = worker.run_once()
        row = worker.runner.run(bound.driver.state(job_id))
        effect = worker.runner.run(bound.effects.get("bind.send", key))
    finally:
        worker.close()
    assert row is not None
    assert effect is not None
    assert (claimed, row["state"], row["result"], effect.state) == (
        1,
        "succeeded",
        {"sent": key},
        "confirmed",
    )
    assert committed(tables, tables.jobs, "id::text", job_id) == 0
    assert committed(tables, tables.effects, "key", key) == 0


def test_refuses_a_heartbeat_thread_on_the_bound_driver(
    tables: QueueTables, sync_db: Sessions
) -> None:
    bound = bind_queue(sync_db().connection(), config=config(tables))
    with pytest.raises(LaunchwrightError) as caught:
        SyncWorker(bound.driver, [], SyncWorkerOptions(heartbeat_ms=10_000))
    assert (bound.driver.shares_connection, caught.value.code) == (True, "queue.worker.heartbeat")
