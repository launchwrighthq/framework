"""TS creates API keys through the `api` module; Python checks the same keys."""

import json
import subprocess
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import sqlalchemy as sa
from launchwright.auth import verify_api_key
from launchwright.auth.services.api_keys import ApiKeyActor
from launchwright.db import create_engine, load_tables, session

MODULE = Path(__file__).parents[4]
ROOT = MODULE.parents[1]
WRITER = MODULE / "ts" / "tests" / "support" / "api-key-writer.mts"


async def test_python_checks_the_api_keys_that_ts_created(tmp_path: Path, db_url: str) -> None:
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
    out: dict[str, Any] = json.loads(run.stdout.strip().splitlines()[-1])
    cases: list[dict[str, Any]] = out["cases"]

    table = load_tables(tmp_path / "snapshot.json")["api_keys"].name
    assert table == f"lwapi_keys_{suffix}"
    engine = create_engine(db_url)
    try:
        async with session(engine) as s:
            got = {c["name"]: await verify_api_key(s, c["key"], table=table) for c in cases}
            later = datetime.now(UTC) + timedelta(days=1)
            live_key = next(c["key"] for c in cases if c["name"] == "live")
            assert await verify_api_key(s, live_key, table=table, now=later) is not None

        for c in cases:
            actor = got[c["name"]]
            if c["ts"] is None:
                assert actor is None, c["name"]
            else:
                assert actor == ApiKeyActor(
                    user_id=c["ts"]["userId"],
                    tenant_id=c["ts"]["tenantId"],
                    via="api-key",
                    scopes=tuple(c["ts"]["scopes"]),
                    key_id=c["ts"]["id"],
                ), c["name"]

        live = got["live"]
        assert isinstance(live, ApiKeyActor)
        assert live.via == "api-key"
        assert live.user_id == out["user"]
        assert live.tenant_id == out["tenant"]
        assert live.scopes == ("notes.publish", "notes.read")
        for name in ("revoked", "expired", "wrongSecret", "malformed"):
            assert got[name] is None, name
    finally:
        async with engine.begin() as conn:
            await conn.execute(sa.text(f'DROP TABLE IF EXISTS "{table}" CASCADE'))
        await engine.dispose()
