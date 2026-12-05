"""The Python operator controls on the worker database of lw test: each one changes the job row
as the TS statement of ``services/controls.mts`` does."""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator, Iterator

import psycopg
import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.queue import (
    Done,
    PostgresEffectStore,
    PostgresQueueDriver,
    QueueManager,
    settled_event,
)

from ...support.queue_tables import QueueTables, queue_tables


@pytest.fixture
def tables(db_url: str) -> Iterator[QueueTables]:
    with queue_tables(db_url) as found:
        yield found


@pytest.fixture
def driver(tables: QueueTables) -> PostgresQueueDriver:
    return PostgresQueueDriver(tables.config)


@pytest.fixture
async def pattern(driver: PostgresQueueDriver) -> AsyncIterator[str]:
    """A kind pattern of this test only; its pause goes after the test."""
    found = f"ctl.k{uuid.uuid4().hex[:8]}.*"
    yield found
    await driver.unpause_kind(found)


def columns(tables: QueueTables, job_id: str) -> tuple[object, ...]:
    with psycopg.connect(tables.url) as conn:
        query = (
            "SELECT state, paused_from, attempts, lease_losses, cancel_requested_at IS NOT NULL"
            f' FROM "{tables.jobs}" WHERE id = %s'
        )
        found = conn.execute(query.encode(), (job_id,)).fetchone()
    assert found is not None
    return tuple(found)


async def test_cancels_a_queued_job_and_asks_a_running_one_to_stop(
    driver: PostgresQueueDriver, tables: QueueTables
) -> None:
    queued = await driver.enqueue("ctl.cancel", {}, tenant_id=None)
    assert await driver.cancel(queued) == "cancelled"
    running = await driver.enqueue("ctl.cancel", {}, tenant_id=None)
    await driver.claim(["ctl.cancel"], "w1", 30_000, 1)
    assert await driver.cancel(running) == "requested"
    assert await driver.heartbeat(running, 30_000, "w1") is True
    with pytest.raises(LaunchwrightError) as ended:
        await driver.cancel(queued)
    assert (columns(tables, queued), columns(tables, running), ended.value.code) == (
        ("cancelled", None, 0, 0, False),
        ("running", None, 1, 0, True),
        "queue.job.state",
    )


async def test_pauses_a_waiting_job_and_unpauses_it_to_waiting(
    driver: PostgresQueueDriver, tables: QueueTables
) -> None:
    job_id = await driver.enqueue("ctl.wait", {}, tenant_id=None)
    await driver.claim(["ctl.wait"], "w1", 30_000, 1)
    await driver.suspend(job_id, f"gpu.done:{job_id}", owner="w1")
    await driver.pause(job_id)
    paused = columns(tables, job_id)
    await driver.unpause(job_id)
    assert (paused, columns(tables, job_id)) == (
        ("paused", "waiting", 0, 0, False),
        ("waiting", None, 0, 0, False),
    )


async def test_queues_a_paused_waiting_job_at_unpause_after_its_resume(
    driver: PostgresQueueDriver, tables: QueueTables
) -> None:
    job_id = await driver.enqueue("ctl.held", {}, tenant_id=None)
    await driver.claim(["ctl.held"], "w1", 30_000, 1)
    event = f"gpu.done:{job_id}"
    await driver.suspend(job_id, event, owner="w1")
    await driver.pause(job_id)
    assert await driver.resume(event) == 0
    held = columns(tables, job_id)
    await driver.unpause(job_id)
    [claimed] = await driver.claim(["ctl.held"], "w1", 30_000, 1)
    assert (held, claimed.id) == (("paused", "queued", 0, 0, False), job_id)


async def test_replays_a_dead_job_with_its_counts_at_zero(
    driver: PostgresQueueDriver, tables: QueueTables
) -> None:
    job_id = await driver.enqueue("ctl.dead", {}, tenant_id=None)
    await driver.claim(["ctl.dead"], "w1", 30_000, 1)
    await driver.fail(job_id, "RuntimeError: x", None, "w1")
    await driver.replay(job_id)
    with pytest.raises(LaunchwrightError) as again:
        await driver.replay(job_id)
    assert (columns(tables, job_id), again.value.code) == (
        ("queued", None, 0, 0, False),
        "queue.job.state",
    )


async def test_pauses_and_unpauses_a_kind_pattern(
    driver: PostgresQueueDriver, pattern: str
) -> None:
    kind = pattern.replace("*", "run")
    job_id = await driver.enqueue(kind, {}, tenant_id=None)
    await driver.pause_kind(pattern, "admin-1", "provider outage")
    await driver.pause_kind(pattern, "admin-2", "still down")
    paused = await driver.claim([kind], "w1", 30_000, 1)
    listed = [(p.pattern, p.actor_id, p.reason) for p in await driver.kind_pauses()]
    removed = (await driver.unpause_kind(pattern), await driver.unpause_kind(pattern))
    [claimed] = await driver.claim([kind], "w1", 30_000, 1)
    assert (paused, (pattern, "admin-2", "still down") in listed, removed, claimed.id) == (
        [],
        True,
        (True, False),
        job_id,
    )


async def test_refuses_a_kind_pattern_with_other_characters(driver: PostgresQueueDriver) -> None:
    with pytest.raises(LaunchwrightError) as caught:
        await driver.pause_kind("Account.*", "admin-1", "typo")
    assert caught.value.code == "queue.pause.pattern"


async def test_settles_an_uncertain_effect_by_decision_and_wakes_its_job(
    driver: PostgresQueueDriver, tables: QueueTables
) -> None:
    job_id = await driver.enqueue("ctl.effect", {}, tenant_id=None)
    await driver.claim(["ctl.effect"], "w1", 30_000, 1)
    store = PostgresEffectStore(driver.config)
    effect_id = str(uuid.uuid4())
    await store.submit(effect_id, job_id, "w1", "report.push", "k1", "manual", {}, ["reserved"])
    await store.uncertain(effect_id, "TimeoutError: no answer")
    await driver.suspend(job_id, settled_event(effect_id), owner="w1")
    manager = QueueManager({"default": "postgres", "drivers": {"postgres": tables.config}})
    await manager.decide_effect(effect_id, Done({"id": "r-1"}))
    row = await store.row(effect_id)
    assert row is not None
    assert (row.state, row.result, columns(tables, job_id)[0]) == (
        "confirmed",
        {"id": "r-1"},
        "queued",
    )
