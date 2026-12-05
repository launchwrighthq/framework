"""The effect import writer: settled and uncertain rows in the caller's transaction, a pair keeps
its first row, and the states it does not write are refused."""

from __future__ import annotations

from collections.abc import Iterator
from datetime import UTC, datetime
from typing import Any

import pytest
import sqlalchemy as sa
from launchwright.db.testing import SyncSessions
from launchwright.kernel import LaunchwrightError
from launchwright.queue import (
    ImportedEffect,
    import_effect,
    import_effect_sync,
    reserve_effect_sync,
)
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Session

from ...support.queue_tables import QueueTables, queue_tables

NAME = "report.push"
JOB = "0190f0f0-0000-7000-8000-0000000000cc"
SOURCE_ID = "0190f0f0-0000-7000-8000-0000000000dd"
CREATED = datetime(2026, 3, 1, 10, 0, tzinfo=UTC)
SUBMITTED = datetime(2026, 3, 1, 10, 5, tzinfo=UTC)
SETTLED = datetime(2026, 3, 1, 10, 9, tzinfo=UTC)
COLUMNS = (
    "CAST(job_id AS text) AS job_id, state, policy, payload, result, last_error, calls, checks,"
    " holder, next_check_at, created_at, submitted_at, settled_at"
)


@pytest.fixture
def tables(db_url: str) -> Iterator[QueueTables]:
    with queue_tables(db_url) as found:
        yield found


@pytest.fixture
def session(tables: QueueTables, sync_db: SyncSessions) -> Session:
    """A session in the rolled-back transaction of ``sync_db``, after the tables exist."""
    return sync_db()


def _row(session: Session, table: str, effect_id: str) -> dict[str, Any]:
    found = session.execute(
        sa.text(f'SELECT {COLUMNS} FROM "{table}" WHERE id = CAST(:id AS uuid)'), {"id": effect_id}
    )
    return dict(found.mappings().one())


def _now(session: Session) -> datetime:
    return session.execute(sa.text("SELECT now()")).scalar_one()


def test_writes_an_uncertain_effect_that_the_reconciler_checks_at_once(
    tables: QueueTables, session: Session
) -> None:
    imported = import_effect_sync(
        session,
        NAME,
        "k1",
        state="uncertain",
        error="timeout",
        job_id=JOB,
        payload={"file": "m1"},
        created_at=CREATED,
        table=tables.effects,
    )
    now = _now(session)
    assert imported.inserted is True
    assert _row(session, tables.effects, imported.id) == {
        "job_id": JOB,
        "state": "uncertain",
        "policy": "reconcile",
        "payload": {"file": "m1"},
        "result": None,
        "last_error": "timeout",
        "calls": 1,
        "checks": 0,
        "holder": None,
        "next_check_at": now,
        "created_at": CREATED,
        "submitted_at": CREATED,
        "settled_at": None,
    }


def test_writes_a_manual_uncertain_effect_that_waits_for_an_operator(
    tables: QueueTables, session: Session
) -> None:
    imported = import_effect_sync(
        session, NAME, "k2", state="uncertain", policy="manual", table=tables.effects
    )
    now = _now(session)
    row = _row(session, tables.effects, imported.id)
    assert (row["next_check_at"], row["last_error"], row["created_at"], row["submitted_at"]) == (
        None,
        None,
        now,
        now,
    )


def test_writes_a_confirmed_effect_settled_at_the_import_time(
    tables: QueueTables, session: Session
) -> None:
    imported = import_effect_sync(
        session,
        NAME,
        "k3",
        state="confirmed",
        result={"report": 7},
        calls=2,
        created_at=CREATED,
        submitted_at=SUBMITTED,
        table=tables.effects,
    )
    now = _now(session)
    row = _row(session, tables.effects, imported.id)
    assert (row["state"], row["result"], row["calls"], row["next_check_at"]) == (
        "confirmed",
        {"report": 7},
        2,
        None,
    )
    assert (row["created_at"], row["submitted_at"], row["settled_at"]) == (CREATED, SUBMITTED, now)


def test_writes_a_failed_effect_with_its_error_and_settled_time(
    tables: QueueTables, session: Session
) -> None:
    imported = import_effect_sync(
        session,
        NAME,
        "k4",
        state="failed",
        error="HTTP 400",
        settled_at=SETTLED,
        table=tables.effects,
    )
    row = _row(session, tables.effects, imported.id)
    assert (row["state"], row["last_error"], row["result"], row["settled_at"]) == (
        "failed",
        "HTTP 400",
        None,
        SETTLED,
    )


def test_returns_the_first_row_of_a_pair_on_a_second_import(
    tables: QueueTables, session: Session
) -> None:
    first = import_effect_sync(session, NAME, "k5", state="confirmed", table=tables.effects)
    again = import_effect_sync(
        session, NAME, "k5", state="failed", error="late", table=tables.effects
    )
    assert again == ImportedEffect(first.id, inserted=False)
    assert _row(session, tables.effects, first.id)["state"] == "confirmed"


def test_keeps_the_reserved_row_of_a_pair(tables: QueueTables, session: Session) -> None:
    reserved = reserve_effect_sync(session, NAME, "k6", table=tables.effects)
    imported = import_effect_sync(session, NAME, "k6", state="confirmed", table=tables.effects)
    assert imported == ImportedEffect(reserved, inserted=False)
    assert _row(session, tables.effects, reserved)["state"] == "reserved"


@pytest.mark.parametrize("state", ["reserved", "submitted", "settled"])
def test_refuses_a_state_that_an_import_does_not_write(
    tables: QueueTables, session: Session, state: str
) -> None:
    with pytest.raises(LaunchwrightError) as caught:
        import_effect_sync(session, NAME, "k7", state=state, table=tables.effects)
    assert (caught.value.code, caught.value.context) == ("queue.effect.import", {"state": state})


@pytest.mark.parametrize(
    ("options", "code"),
    [
        ({"state": "confirmed", "policy": "always"}, "queue.effect.policy"),
        ({"state": "uncertain", "policy": "idempotent"}, "queue.effect.import"),
        ({"state": "failed"}, "queue.effect.import"),
        ({"state": "failed", "error": ""}, "queue.effect.import"),
        ({"state": "failed", "error": "x", "result": {"report": 1}}, "queue.effect.import"),
        ({"state": "uncertain", "settled_at": SETTLED}, "queue.effect.import"),
        ({"state": "confirmed", "calls": -1}, "queue.effect.import"),
    ],
)
def test_refuses_options_that_the_state_does_not_allow(
    tables: QueueTables, session: Session, options: dict[str, Any], code: str
) -> None:
    with pytest.raises(LaunchwrightError) as caught:
        import_effect_sync(session, NAME, "k8", table=tables.effects, **options)
    assert caught.value.code == code
    assert session.execute(sa.text(f'SELECT count(*) FROM "{tables.effects}"')).scalar_one() == 0


def test_stores_the_given_effect_id(tables: QueueTables, session: Session) -> None:
    imported = import_effect_sync(
        session, NAME, "k10", state="confirmed", id=SOURCE_ID, table=tables.effects
    )
    assert imported == ImportedEffect(SOURCE_ID, inserted=True)
    assert _row(session, tables.effects, SOURCE_ID)["state"] == "confirmed"


def test_returns_the_row_of_the_pair_for_a_given_id(tables: QueueTables, session: Session) -> None:
    first = import_effect_sync(session, NAME, "k11", state="confirmed", table=tables.effects)
    again = import_effect_sync(
        session, NAME, "k11", state="confirmed", id=SOURCE_ID, table=tables.effects
    )
    assert again == ImportedEffect(first.id, inserted=False)


def test_refuses_an_id_that_another_pair_holds(tables: QueueTables, session: Session) -> None:
    import_effect_sync(session, NAME, "k12", state="confirmed", id=SOURCE_ID, table=tables.effects)
    with pytest.raises(LaunchwrightError) as caught:
        import_effect_sync(
            session, NAME, "k13", state="confirmed", id=SOURCE_ID, table=tables.effects
        )
    assert (caught.value.code, caught.value.context) == ("queue.effect.import", {"id": SOURCE_ID})
    assert isinstance(caught.value.__cause__, sa.exc.IntegrityError)


def test_refuses_an_id_that_is_not_a_uuid(tables: QueueTables, session: Session) -> None:
    with pytest.raises(LaunchwrightError) as caught:
        import_effect_sync(
            session, NAME, "k14", state="confirmed", id="effect-1", table=tables.effects
        )
    assert (caught.value.code, caught.value.context) == ("queue.effect.import", {"id": "effect-1"})
    assert session.execute(sa.text(f'SELECT count(*) FROM "{tables.effects}"')).scalar_one() == 0


async def test_stores_the_given_effect_id_through_the_async_runner(
    tables: QueueTables, db: AsyncSession
) -> None:
    imported = await import_effect(
        db, NAME, "k15", state="confirmed", id=SOURCE_ID, table=tables.effects
    )
    assert imported == ImportedEffect(SOURCE_ID, inserted=True)


async def test_imports_an_effect_through_the_async_runner(
    tables: QueueTables, db: AsyncSession
) -> None:
    first = await import_effect(db, NAME, "k9", state="confirmed", table=tables.effects)
    again = await import_effect(db, NAME, "k9", state="confirmed", table=tables.effects)
    found = await db.execute(
        sa.text(f'SELECT state FROM "{tables.effects}" WHERE id = CAST(:id AS uuid)'),
        {"id": first.id},
    )
    assert (first.inserted, again, found.scalar_one()) == (
        True,
        ImportedEffect(first.id, inserted=False),
        "confirmed",
    )
