"""Typed calls in the caller's transaction on the worker database: the job commits or rolls back
with the caller's change, a live call of one digest is shared, and a reused result adds no job."""

from __future__ import annotations

import hashlib
import uuid
from collections.abc import Iterator

import psycopg
import pytest
import sqlalchemy as sa
from launchwright.db.testing import SyncSessions
from launchwright.gpu.broker import (
    CallGroups,
    CallKeys,
    CallObjects,
    CallOutcome,
    CallRequest,
    ObjectRef,
    call_groups_sync,
    submit_call,
    submit_call_sync,
)
from launchwright.gpu.services.affinity import group_affinity
from launchwright.gpu.tables import gpu_tables
from launchwright.kernel import LaunchwrightError
from launchwright.queue.testing import inbound_table_sql, jobs_table_sql
from launchwright.storage import FakeStorageDriver
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Session

from ....support.state import ENVIRONMENT, NOW, make_resolved, make_state

SERVICE = "speech.transcribe"
AUDIO = b"input audio bytes"
TEXT = b"the transcript"
INPUT = ObjectRef(key="uploads/a.wav", sha256=hashlib.sha256(AUDIO).hexdigest(), size=len(AUDIO))
REQUEST = CallRequest(service=SERVICE, inputs=(INPUT,), params={"lang": "en"})
#: The kind of ``REQUEST`` in the group ``chat``.
SPEECH = {"speech": {"group": "chat", "services": [SERVICE]}}
STOPPED = {"gpu.group.chat.mode": "stop", "gpu.group.chat.queued": "fail"}


@pytest.fixture
def table(db_url: str) -> Iterator[str]:
    name = f"lwg_calls_{uuid.uuid4().hex[:10]}"
    with psycopg.connect(db_url, autocommit=True) as conn:
        for statement in jobs_table_sql(name):
            conn.execute(statement.encode())
    yield name
    with psycopg.connect(db_url, autocommit=True) as conn:
        conn.execute(f'DROP TABLE IF EXISTS "{name}"'.encode())


@pytest.fixture
def objects() -> CallObjects:
    storage = FakeStorageDriver()
    storage.put(INPUT.key, AUDIO)
    return CallObjects(storage, CallKeys())


def test_adds_the_job_in_the_transaction_of_the_caller(
    db_url: str, table: str, objects: CallObjects, sync_db: SyncSessions
) -> None:
    session = sync_db()
    submitted = submit_call_sync(session, REQUEST, objects=objects, table=table)
    again = submit_call_sync(session, REQUEST, objects=objects, table=table)
    query = sa.text(f'SELECT CAST(id AS text), payload FROM "{table}" WHERE kind = :kind')
    [(job_id, payload)] = session.execute(query, {"kind": SERVICE}).all()
    assert (submitted.call_id, again.call_id) == (job_id, job_id)
    assert payload["digest"] == REQUEST.digest
    with psycopg.connect(db_url) as conn:
        outside = conn.execute(f'SELECT count(*) FROM "{table}"'.encode()).fetchone()
    assert outside == (0,)


def test_adds_one_job_per_tenant_for_one_request(
    table: str, objects: CallObjects, sync_db: SyncSessions
) -> None:
    session = sync_db()
    tenants = ("0190f0f0-0000-7000-8000-0000000000aa", "0190f0f0-0000-7000-8000-0000000000bb")
    ids = [
        submit_call_sync(session, REQUEST, objects=objects, table=table, tenant_id=tenant).call_id
        for tenant in (*tenants, *tenants)
    ]
    assert ids[:2] == ids[2:]
    query = sa.text(f'SELECT CAST(id AS text), CAST(tenant_id AS text) FROM "{table}"')
    found = {row[0]: row[1] for row in session.execute(query).all()}
    assert found == dict(zip(ids[:2], tenants, strict=True))


def test_adds_no_job_for_a_reusable_result(
    table: str, objects: CallObjects, sync_db: SyncSessions
) -> None:
    output = ObjectRef(key="calls/out/0", sha256=hashlib.sha256(TEXT).hexdigest(), size=len(TEXT))
    objects.driver.put(output.key, TEXT)
    objects.write_manifest(SERVICE, CallOutcome(digest=REQUEST.digest, outputs=[output]))
    session = sync_db()
    submitted = submit_call_sync(session, REQUEST, objects=objects, table=table)
    assert (submitted.reused, submitted.outputs) == (True, (output,))
    count = session.execute(sa.text(f'SELECT count(*) FROM "{table}"')).scalar_one()
    assert count == 0


async def test_adds_the_job_in_an_async_session(
    table: str, objects: CallObjects, db: AsyncSession
) -> None:
    submitted = await submit_call(db, REQUEST, objects=objects, table=table, max_attempts=2)
    query = sa.text(f'SELECT CAST(id AS text), max_attempts FROM "{table}"')
    rows = (await db.execute(query)).all()
    assert [tuple(r) for r in rows] == [(submitted.call_id, 2)]


@pytest.fixture
def inbound(db_url: str, table: str) -> Iterator[str]:
    name = f"{table}_inbound"
    with psycopg.connect(db_url, autocommit=True) as conn:
        for statement in inbound_table_sql(name):
            conn.execute(statement.encode())
    yield name
    with psycopg.connect(db_url, autocommit=True) as conn:
        conn.execute(f'DROP TABLE IF EXISTS "{name}"'.encode())


def test_resumes_notify_at_once_in_the_caller_transaction_for_a_reused_result(
    db_url: str, table: str, inbound: str, objects: CallObjects, sync_db: SyncSessions
) -> None:
    output = ObjectRef(key="calls/out/0", sha256=hashlib.sha256(TEXT).hexdigest(), size=len(TEXT))
    objects.driver.put(output.key, TEXT)
    objects.write_manifest(SERVICE, CallOutcome(digest=REQUEST.digest, outputs=[output]))
    with psycopg.connect(db_url, autocommit=True) as conn:
        insert = f"INSERT INTO \"{table}\" (kind, state, lease_owner)"
        conn.execute(f"{insert} VALUES ('task.run', 'waiting', 'e1')".encode())
    session = sync_db()
    submitted = submit_call_sync(
        session, REQUEST, objects=objects, table=table, inbound_table=inbound, notify="e1"
    )
    state = sa.text(f"SELECT state FROM \"{table}\" WHERE kind = 'task.run'")
    assert (submitted.reused, session.execute(state).scalar_one()) == (True, "queued")
    with psycopg.connect(db_url) as conn:
        outside = conn.execute(f"SELECT state FROM \"{table}\" WHERE kind = 'task.run'".encode())
        assert outside.fetchone() == ("waiting",)


def test_stores_notify_on_a_new_call(
    table: str, objects: CallObjects, sync_db: SyncSessions
) -> None:
    session = sync_db()
    submitted = submit_call_sync(session, REQUEST, objects=objects, table=table, notify="e2")
    query = sa.text(f'SELECT CAST(id AS text), notify FROM "{table}"')
    assert [tuple(r) for r in session.execute(query).all()] == [(submitted.call_id, "e2")]


def affinities(session: Session, table: str) -> list[str | None]:
    return list(session.execute(sa.text(f'SELECT affinity FROM "{table}"')).scalars())


def test_stores_the_affinity_of_the_group_in_the_transaction_of_the_caller(
    table: str, objects: CallObjects, sync_db: SyncSessions
) -> None:
    session = sync_db()
    groups = CallGroups(make_resolved(pools=SPEECH).plan)
    submit_call_sync(session, REQUEST, objects=objects, table=table, group="chat", groups=groups)
    assert affinities(session, table) == [group_affinity("chat")]


async def test_stores_the_affinity_of_the_group_in_an_async_session(
    table: str, objects: CallObjects, db: AsyncSession
) -> None:
    groups = CallGroups(make_resolved(pools=SPEECH).plan)
    await submit_call(db, REQUEST, objects=objects, table=table, group="chat", groups=groups)
    found = await db.execute(sa.text(f'SELECT affinity FROM "{table}"'))
    assert list(found.scalars()) == [group_affinity("chat")]


def test_refuses_a_submit_at_a_limit_that_the_state_of_its_own_environment_shows(
    table: str, objects: CallObjects, sync_db: SyncSessions
) -> None:
    session = sync_db()
    states = gpu_tables(fleet_state=f"{table}_state").fleet_state
    states.create(session.connection())
    resolved = make_resolved(STOPPED, pools=SPEECH)
    row = {"environment": ENVIRONMENT, "at": NOW, "state": make_state(resolved)}
    session.execute(sa.insert(states).values(**row))

    def submit(environment: str) -> None:
        groups = call_groups_sync(
            session,
            resolved.plan,
            environment=environment,
            state_table=states.name,
            clock=lambda: NOW,
        )
        submit_call_sync(
            session, REQUEST, objects=objects, table=table, group="chat", groups=groups
        )

    with pytest.raises(LaunchwrightError) as info:
        submit(ENVIRONMENT)
    assert info.value.code == "gpu.limit.reached"
    assert affinities(session, table) == []
    submit("staging")
    assert affinities(session, table) == [group_affinity("chat")]
