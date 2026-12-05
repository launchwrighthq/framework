"""TS writes roles and assignments through RbacStore; Python reads the same leaves."""

import json
import subprocess
import uuid
from pathlib import Path
from typing import Any

import sqlalchemy as sa
from launchwright.db import create_engine, load_tables, session
from launchwright.rbac import RbacReader, RbacTables

MODULE = Path(__file__).parents[3]
ROOT = MODULE.parents[1]
WRITER = MODULE / "ts" / "tests" / "support" / "cross-writer.mts"
TENANT_A = "0190f0f0-0000-7000-8000-00000000000a"
TENANT_B = "0190f0f0-0000-7000-8000-00000000000b"


async def test_python_reads_the_leaves_that_ts_wrote(tmp_path: Path, db_url: str) -> None:
    suffix = uuid.uuid4().hex[:12]
    run = subprocess.run(
        ["node", "--import", "tsx", str(WRITER), db_url, str(tmp_path), suffix],
        cwd=ROOT,
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
    )
    assert run.returncode == 0, run.stderr
    cases: list[dict[str, Any]] = json.loads(run.stdout.strip().splitlines()[-1])["cases"]

    tables = RbacTables.from_snapshot(load_tables(tmp_path / "snapshot.json"))
    assert tables.roles.name == f"lwrbac_roles_{suffix}"
    engine = create_engine(db_url)
    try:
        async with session(engine) as s:
            reader = RbacReader(s, tables)
            for case in cases:
                held = await reader.permissions_of(case["user"], case["tenant"])
                where = f"{case['user']} in {case['tenant']}"
                assert held.owner == case["owner"], where
                if case["owner"]:
                    assert all(p in held for p in case["permissions"]), where
                else:
                    assert held.leaves == frozenset(case["permissions"]), where

            assert await reader.can("u1", "notes.write", TENANT_A)
            assert not await reader.can("u1", "notes.write", TENANT_B)
            assert await reader.can("u1", "notes.publish", TENANT_B)
            assert await reader.can("u1", "notes.read", None)
            assert await reader.can("lead", "roles.write", TENANT_B)
            assert not await reader.can("lead", "roles.write", TENANT_A)
            assert await reader.can("boss", "notes.publish", TENANT_A)

        by_key = {(c["user"], c["tenant"]): c for c in cases}
        assert by_key[("u1", TENANT_A)]["permissions"] == [
            "notes.read",
            "notes.write",
            "roles.read",
        ]
        assert by_key[("u1", None)]["permissions"] == ["notes.read"]
        assert by_key[("nobody", TENANT_A)]["permissions"] == []
    finally:
        async with engine.begin() as conn:
            names = ", ".join(
                f'"{t.name}"' for t in (tables.user_roles, tables.role_permissions, tables.roles)
            )
            await conn.execute(sa.text(f"DROP TABLE IF EXISTS {names}"))
        await engine.dispose()
