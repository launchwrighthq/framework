"""TS writes users and sessions through SessionService; Python checks the same tokens."""

import json
import subprocess
import uuid
from pathlib import Path
from typing import Any

import pytest
import sqlalchemy as sa
from launchwright.auth import verify_session
from launchwright.db import create_engine, load_tables, session
from launchwright.kernel import Actor, LaunchwrightError
from sqlalchemy.ext.asyncio import AsyncSession

MODULE = Path(__file__).parents[3]
ROOT = MODULE.parents[1]
WRITER = MODULE / "ts" / "tests" / "support" / "cross-writer.mts"


async def _check_operator_case(
    s: AsyncSession, case: dict[str, Any], config: dict[str, Any], tables: dict[str, str]
) -> None:
    """One operator session: Python refuses or accepts it as the TS session guard does."""
    verify = verify_session(s, case["token"], audience="operator", config=config, tables=tables)
    if case["refused"]:
        with pytest.raises(LaunchwrightError) as caught:
            await verify
        assert caught.value.code == "auth.totp.required", case["name"]
        return
    actor = await verify
    expected = case["ts"]
    if expected is None:
        assert actor is None, case["name"]
        return
    assert actor == Actor(
        user_id=expected["userId"], tenant_id=expected["tenantId"], via="session"
    ), case["name"]


async def test_python_checks_the_sessions_that_ts_wrote(tmp_path: Path, db_url: str) -> None:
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

    loaded = load_tables(tmp_path / "snapshot.json")
    tables = {key: loaded[f"auth_{key}"].name for key in ("users", "sessions", "totp")}
    assert tables["sessions"] == f"lwauth_sessions_{suffix}"
    engine = create_engine(db_url)
    try:
        async with session(engine) as s:
            got = {c["name"]: await verify_session(s, c["token"], tables=tables) for c in cases}

        for c in cases:
            actor = got[c["name"]]
            if c["ts"] is None:
                assert actor is None, c["name"]
            else:
                assert actor == Actor(
                    user_id=c["ts"]["userId"],
                    tenant_id=c["ts"]["tenantId"],
                    via="session",
                    impersonator_id=c["ts"]["impersonatorId"],
                ), c["name"]

        assert got["live"] == Actor(user_id=out["ada"], tenant_id=out["tenant"], via="session")
        assert got["imp"] is not None
        assert got["imp"].impersonator_id == out["admin"]
        assert got["impFresh"] is not None
        for name in ("revoked", "idle", "impIdle", "old", "gone", "malformed"):
            assert got[name] is None, name

        async with session(engine) as s:
            as_cookie = await verify_session(s, out["bearer"], tables=tables)
            as_bearer = await verify_session(s, out["bearer"], transport="bearer", tables=tables)
        assert as_cookie is None
        assert as_bearer is not None
        assert as_bearer.user_id == out["bearerTs"]

        refused = {c["name"]: c["refused"] for c in out["operator"]}
        assert refused == {"opNoFactor": True, "opFactor": False, "opIdle": False}
        async with session(engine) as s:
            for c in out["operator"]:
                await _check_operator_case(s, c, out["authConfig"], tables)
    finally:
        names = ", ".join(f'"{t.name}"' for t in loaded.values())
        async with engine.begin() as conn:
            await conn.execute(sa.text(f"DROP TABLE IF EXISTS {names} CASCADE"))
        await engine.dispose()
