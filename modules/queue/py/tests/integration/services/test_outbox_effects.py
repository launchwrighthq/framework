"""``ctx.effect`` of an outbox listener on the test Postgres."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

import psycopg
import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.queue import (
    EventEnvelope,
    Outbox,
    OutboxContext,
    OutboxEffectStore,
    OutboxEvent,
    PostgresConfig,
    outbox_effect_key,
    write_outbox,
)
from launchwright.queue.services.outbox_effects import outbox_ledger
from launchwright.testing import FakeClock

from ...support.queue_tables import queue_tables

EVENT = "media.render_done"


async def test_runs_a_listener_effect_once_across_a_retry(db_url: str, clock: FakeClock) -> None:
    calls: list[str] = []
    runs: list[object] = []

    def send(key: str) -> dict[str, str]:
        calls.append(key)
        return {"id": key}

    async def listen(e: EventEnvelope, ctx: OutboxContext) -> None:
        runs.append(await ctx.effect("mail.send", send))
        if len(runs) == 1:
            raise RuntimeError("crash after the send")

    with queue_tables(db_url) as tables:
        box = Outbox(db_url, table=tables.outbox, effects_table=tables.effects, clock=clock)
        box.on(EVENT, listen, listener="mailer")
        async with await psycopg.AsyncConnection.connect(db_url) as conn, conn.transaction():
            event_id = await write_outbox(conn, OutboxEvent(EVENT), table=tables.outbox)
        assert (await box.relay(), await box.relay()) == (1, 1)
        rows = tables.rows(tables.effects)
    key = outbox_effect_key(event_id, "mailer")
    assert (calls, runs) == ([key], [{"id": key}, {"id": key}])
    found = [(r["job_id"], r["key"], r["state"], r["calls"], r["holder"]) for r in rows]
    assert found == [(None, key, "confirmed", 1, "outbox:mailer")]


async def test_refuses_an_effect_after_the_outbox_lease_ended(db_url: str) -> None:
    calls: list[str] = []
    event_id = str(uuid.uuid4())
    lease = datetime.now(UTC) - timedelta(seconds=1)
    with queue_tables(db_url) as tables:
        with psycopg.connect(db_url, autocommit=True) as conn:
            conn.execute(
                f'INSERT INTO "{tables.outbox}" (id, name, lease_until)'
                " VALUES (%s, %s, %s)".encode(),
                (event_id, EVENT, lease),
            )
        config = PostgresConfig(url=db_url, effects_table=tables.effects)
        store = OutboxEffectStore(
            config, None, outbox=tables.outbox, event_id=event_id, lease_until=lease
        )
        ctx = OutboxContext(event_id, "mailer", outbox_ledger(store, None))
        with pytest.raises(LaunchwrightError) as caught:
            await ctx.effect("mail.send", calls.append)
        rows = tables.rows(tables.effects)
    assert (caught.value.code, calls, rows) == ("queue.lease.lost", [], [])
