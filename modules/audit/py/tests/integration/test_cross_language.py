"""TS creates the audit table and writes one row; Python writes the same row; TS reads both."""

import json
import subprocess
import uuid
from pathlib import Path
from typing import Any

import sqlalchemy as sa
from launchwright.audit import Actor, AuditEntry, AuditLog, AuditQuery, record
from launchwright.db import create_engine, session

MODULE = Path(__file__).parents[3]
ROOT = MODULE.parents[1]
FIXTURES = MODULE / "fixtures"
SCRIPT = MODULE / "ts" / "tests" / "support" / "cross.mts"


def _node(*args: str) -> Any:
    run = subprocess.run(
        ["node", "--import", "tsx", str(SCRIPT), *args],
        cwd=ROOT,
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
    )
    assert run.returncode == 0, run.stderr
    return json.loads(run.stdout.strip().splitlines()[-1])


async def test_python_writes_rows_that_ts_reads(db_url: str) -> None:
    name = f"lwaudit_{uuid.uuid4().hex[:12]}"
    sample = json.loads((FIXTURES / "sample.json").read_text())
    tenant = sample["tenantId"]
    actor = Actor(
        user_id=sample["actor"]["userId"],
        tenant_id=tenant,
        via=sample["actor"]["via"],
        impersonator_id=sample["actor"]["impersonatorId"],
    )
    engine = create_engine(db_url)
    try:
        ts_id = _node("setup", db_url, name)["id"]

        log = AuditLog(engine, name, ["phone"])
        py_id = await log.record(
            actor=actor,
            action=sample["action"],
            entity=sample["entity"],
            entity_id=sample["entityId"],
            before=sample["before"],
            after=sample["after"],
            tenant_id=tenant,
            via=sample["via"],
            meta=sample["meta"],
        )
        async with session(engine) as s:
            other_id = await record(
                s,
                AuditEntry(
                    action="notes.archive",
                    entity="note",
                    entity_id="c2",
                    tenant_id=tenant,
                    after={"archived": True},
                ),
                actor=Actor(user_id="job", tenant_id=tenant, via="system"),
                table=log.table,
            )

        read = _node("read", db_url, name, tenant, "1")
        rows = {row["id"]: row for row in read["rows"]}
        assert read["pages"] == 3
        assert set(rows) == {ts_id, py_id, other_id}

        ts_row, py_row = rows[ts_id], rows[py_id]
        for field in ("before", "after", "meta", "actorId", "impersonatorId", "via", "action"):
            assert py_row[field] == ts_row[field], field
        assert py_row["actorId"] == "user-bob"
        assert py_row["impersonatorId"] == "user-admin"
        assert py_row["via"] == "api-key"
        assert py_row["before"] == {
            "status": "draft",
            "apiToken": "[redacted]",
            "profile": {"phone": "[redacted]", "city": "A"},
        }
        assert py_row["after"] == {
            "status": "published",
            "apiToken": "[redacted]",
            "profile": {"phone": "[redacted]", "city": "B"},
            "tags": ["x"],
        }
        assert py_row["meta"] == {"ip": "10.0.0.1", "secret": "[redacted]"}
        assert rows[other_id]["before"] is None
        assert rows[other_id]["via"] == "system"
        assert uuid.UUID(py_id).version == 7
    finally:
        async with engine.begin() as conn:
            await conn.execute(sa.text(f'DROP TABLE IF EXISTS "{name}"'))
        await engine.dispose()


async def test_a_cursor_of_a_field_order_pages_on_the_other_side(db_url: str) -> None:
    name = f"lwaudit_{uuid.uuid4().hex[:12]}"
    tenant = json.loads((FIXTURES / "sample.json").read_text())["tenantId"]
    engine = create_engine(db_url)
    try:
        _node("setup", db_url, name)
        log = AuditLog(engine, name)
        for i, user in enumerate(["cy", "ann", "bob", "ann", "dee"]):
            await log.record(
                actor=Actor(user_id=user, tenant_id=tenant),
                action=f"a.{i % 2}",
                before=None,
                after=None,
                tenant_id=tenant,
            )
        full = await log.query(AuditQuery(tenant_id=tenant, limit=50, order="-actor"))
        expected = [r.id for r in full.rows]

        ts_first = _node("page", db_url, name, tenant, "2", "-actor")
        py_rest = await log.query(
            AuditQuery(tenant_id=tenant, limit=50, order="-actor", cursor=ts_first["nextCursor"])
        )
        assert ts_first["ids"] + [r.id for r in py_rest.rows] == expected

        py_first = await log.query(AuditQuery(tenant_id=tenant, limit=2, order="-actor"))
        assert py_first.next_cursor is not None
        ts_rest = _node("page", db_url, name, tenant, "50", "-actor", py_first.next_cursor)
        assert [r.id for r in py_first.rows] + ts_rest["ids"] == expected
    finally:
        async with engine.begin() as conn:
            await conn.execute(sa.text(f'DROP TABLE IF EXISTS "{name}"'))
        await engine.dispose()
