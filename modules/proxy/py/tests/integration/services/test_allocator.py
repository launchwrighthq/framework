"""The ``assign`` cases of ``fixtures/contract/pool.cases.json`` on the test Postgres. The TS suite
runs the same cases."""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from datetime import datetime
from typing import Any

import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.proxy import Assignment
from launchwright.proxy.services.exit_store import ExitStore
from launchwright.testing import FakeClock
from sqlalchemy.ext.asyncio import AsyncEngine

from ...support.pool import (
    TABLES,
    history,
    insert_assignment,
    insert_ban,
    insert_exit,
    make_pool,
    sealed_box,
)
from ...support.pool_cases import POOL_CASES, cases_of


async def _outcome(run: Callable[[], Awaitable[Assignment | None]]) -> dict[str, Any]:
    try:
        a = await run()
    except LaunchwrightError as e:
        return {"error": e.code}
    if a is None:
        return {"null": True}
    return {
        "exit": a.exit_id,
        "profile": a.profile,
        "country": a.exit.country,
        "expires": a.expires_at is not None,
    }


def _shape(seen: dict[str, Any], want: dict[str, Any]) -> dict[str, Any]:
    if "notExit" in want:
        other = seen.get("exit") == want["notExit"]
        return {
            "profile": seen.get("profile"),
            "country": seen.get("country"),
            "notExit": seen.get("exit") if other else want["notExit"],
            "expires": seen.get("expires"),
        }
    return {k: seen.get(k) for k in want}


async def _seed(engine: AsyncEngine, s: dict[str, Any], box: Any, now: datetime) -> None:
    for x in s.get("exits", []):
        expires = x.get("expiresAt")
        await insert_exit(
            engine,
            box,
            now,
            profile=x["profile"],
            id=x["id"],
            driver=s["profiles"][x["profile"]]["driver"],
            country=x.get("country"),
            ip=x.get("ip"),
            host=x.get("host"),
            port=x.get("port", 8000),
            expires_at=datetime.fromisoformat(expires) if expires else None,
        )
    for a in s.get("assignments", []):
        for holder in a["holders"]:
            await insert_assignment(engine, now, exit=a["exit"], task=a["task"], holder=holder)
    for b in s.get("bans", []):
        await insert_ban(engine, now, exit=b["exit"], task=b["task"], subject=b["subject"])


@pytest.mark.parametrize("case", cases_of("assign"), ids=lambda c: c["name"])
async def test_runs_the_allocator_scenario(pool_db: AsyncEngine, case: dict[str, Any]) -> None:
    s = case["input"]
    want: list[dict[str, Any]] = case["expect"]
    clock = FakeClock(POOL_CASES["now"])
    box = sealed_box()
    now = clock.now()
    config: dict[str, Any] = {"profiles": s["profiles"], "tasks": s["tasks"]}
    for key in ("fallback", "defaultCountry"):
        if key in s:
            config[key] = s[key]
    pool = make_pool(pool_db, config, box=box, clock=clock)
    await _seed(pool_db, s, box, now)

    seen: list[dict[str, Any]] = []
    for i, step in enumerate(s["steps"]):
        if "assign" in step:
            req = step["assign"]
            expected = next((w for w in want if w["step"] == i), {})
            got = await _outcome(
                lambda req=req: pool.assign(
                    req["holder"],
                    req["task"],
                    country=req.get("country"),
                    subject=req.get("subject"),
                )
            )
            shape = {k: v for k, v in expected.items() if k != "step"}
            seen.append({"step": i, **_shape(got, shape)})
        elif "load" in step:
            load = {r.exit_id: r.live for r in await pool.load(step["load"])}
            seen.append({"step": i, "load": load})
        elif "release" in step:
            await pool.release(step["release"]["holder"], step["release"]["task"])
        elif "invalidate" in step:
            await ExitStore(pool_db, TABLES).invalidate(step["invalidate"], now)
        elif "history" in step:
            h = step["history"]
            seen.append({"step": i, "history": await history(pool_db, h["holder"], h["task"])})
    assert seen == want
