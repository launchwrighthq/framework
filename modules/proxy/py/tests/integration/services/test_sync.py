"""``sync`` on the test Postgres: two Webshare plans on one key, dropped exits, an empty list and
bans, on recorded routes. TS twin: ``ts/tests/integration/services/sync.test.mts``."""

from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Any

import pytest
import respx
import sqlalchemy as sa
from launchwright.kernel import LaunchwrightError
from launchwright.proxy import ProxyPool, WebshareProxyProvider
from launchwright.proxy.testing.recorded import override, recorded
from launchwright.testing import FakeClock
from sqlalchemy.ext.asyncio import AsyncEngine

from ...support.pool import TABLES, LogSink, fixture, history, make_pool, sink_logger

P = fixture("routes", "webshare-plans.json")
TASKS = {"monitor": "webshare_dc|webshare_re", "providers": "webshare_dc"}


@dataclass
class Setup:
    pool: ProxyPool
    router: respx.Router
    sink: LogSink


def setup(engine: AsyncEngine, name: str) -> Setup:
    client, router = recorded(P["routes"])
    log, sink = sink_logger(f"test.proxy.sync.{name}")
    pool = make_pool(
        engine,
        {"profiles": P["profiles"], "tasks": TASKS},
        clock=FakeClock("2026-11-16T12:00:00+00:00"),
        logger=log,
    )
    pool.profiles.extend(
        "webshare",
        lambda cfg, *, profile, now: WebshareProxyProvider(cfg, profile=profile, client=client),
    )
    return Setup(pool, router, sink)


async def rows(engine: AsyncEngine) -> list[tuple[Any, ...]]:
    e = TABLES.exits
    stmt = sa.select(e.c.id, e.c.profile, e.c.plan, e.c.valid, e.c.revision).order_by(e.c.id)
    async with engine.connect() as conn:
        return [tuple(r) for r in await conn.execute(stmt)]


async def test_lists_two_plans_of_one_key_into_two_sets_of_rows(pool_db: AsyncEngine) -> None:
    s = setup(pool_db, "plans")
    results = await s.pool.sync()
    assert [(r.profile, r.outcome, r.added) for r in results] == [
        ("webshare_dc", "listed", 3),
        ("webshare_re", "listed", 3),
    ]
    dc, re = P["profiles"]["webshare_dc"]["planId"], P["profiles"]["webshare_re"]["planId"]
    assert [c.request.url.params["plan_id"] for c in s.router.calls] == [dc, re]
    assert await rows(pool_db) == [
        ("webshare_dc:3101", "webshare_dc", dc, True, 1),
        ("webshare_dc:3102", "webshare_dc", dc, True, 1),
        ("webshare_dc:9001", "webshare_dc", dc, True, 1),
        ("webshare_re:4101", "webshare_re", re, True, 1),
        ("webshare_re:4102", "webshare_re", re, True, 1),
        ("webshare_re:9001", "webshare_re", re, True, 1),
    ]


async def test_seals_each_secret_with_the_aad_of_its_row(pool_db: AsyncEngine) -> None:
    s = setup(pool_db, "sealed")
    await s.pool.sync()
    listed = P["routes"][0]["body"]["results"]
    async with pool_db.connect() as conn:
        raw = (await conn.execute(sa.text("select id, secret from proxy_exits order by id"))).all()
    assert all(
        r.secret.startswith("v1.") and all(x["password"] not in r.secret for x in listed)
        for r in raw
    )
    a = await s.pool.assign("h", "providers", country="DE")
    assert a is not None
    assert a.exit.secret() == listed[1]["password"]
    async with pool_db.begin() as conn:
        await conn.execute(
            sa.text(
                "update proxy_exits set secret = (select secret from proxy_exits"
                " where id = 'webshare_dc:3101') where id = 'webshare_dc:3102'"
            )
        )
    with pytest.raises(LaunchwrightError) as caught:
        await s.pool.assign("h", "providers", country="DE")
    assert caught.value.code == "proxy.exit.sealed"


async def test_marks_a_dropped_exit_invalid_and_releases_its_holders(pool_db: AsyncEngine) -> None:
    s = setup(pool_db, "dropped")
    await s.pool.sync()
    a = await s.pool.assign("h", "providers", country="DE")
    assert a is not None
    assert a.exit_id == "webshare_dc:3102"
    override(s.router, "GET", P["dropped"]["url"], P["dropped"])
    [result] = await s.pool.sync("webshare_dc")
    assert (result.outcome, result.invalidated, result.released) == ("listed", 1, 1)
    assert ("webshare_dc:3102", False) in [(r[0], r[3]) for r in await rows(pool_db)]
    assert await history(pool_db, "h") == ["exit_invalid"]


async def test_changes_no_row_for_an_empty_list_and_logs_one_error(pool_db: AsyncEngine) -> None:
    s = setup(pool_db, "empty")
    await s.pool.sync()
    before = await rows(pool_db)
    override(s.router, "GET", P["empty"]["url"], P["empty"])
    [result] = await s.pool.sync("webshare_dc")
    assert result.outcome == "empty"
    assert await rows(pool_db) == before
    errors = [r for r in s.sink.records if r.getMessage() == "proxy.sync.empty"]
    assert [(r.levelno, getattr(r, "profile", None)) for r in errors] == [
        (logging.ERROR, "webshare_dc")
    ]


async def test_keeps_a_ban_through_a_sync_that_lists_the_exit_again(pool_db: AsyncEngine) -> None:
    s = setup(pool_db, "ban")
    await s.pool.sync()
    await s.pool.ban("webshare_dc:3101", "providers", reason="refused by the service")
    await s.pool.sync()
    b = TABLES.bans
    async with pool_db.connect() as conn:
        banned = list(
            (await conn.execute(sa.select(b.c.exit_id).where(b.c.task == "providers"))).scalars()
        )
    a = await s.pool.assign("h", "providers", country="US")
    assert (banned, a and a.exit_id) == (["webshare_dc:3101"], "webshare_dc:9001")


async def test_adds_one_to_revision_when_a_listed_password_changes(pool_db: AsyncEngine) -> None:
    s = setup(pool_db, "revision")
    await s.pool.sync()
    first = P["routes"][0]
    results = [
        {**x, "password": "dc-pass-new"} if i == 0 else x
        for i, x in enumerate(first["body"]["results"])
    ]
    override(
        s.router,
        "GET",
        first["url"],
        {"status": 200, "body": {**first["body"], "results": results}},
    )
    await s.pool.sync("webshare_dc")
    assert [(r[0], r[4]) for r in await rows(pool_db) if r[1] == "webshare_dc"] == [
        ("webshare_dc:3101", 2),
        ("webshare_dc:3102", 1),
        ("webshare_dc:9001", 1),
    ]


async def test_opens_only_the_breaker_of_the_refused_profile(pool_db: AsyncEngine) -> None:
    s = setup(pool_db, "refused")
    override(s.router, "GET", P["refused"]["url"], P["refused"])
    results = await s.pool.sync()
    assert [(r.profile, r.outcome) for r in results] == [
        ("webshare_dc", "listed"),
        ("webshare_re", "failed"),
    ]
    states = [await s.pool.breaker.state(p) for p in ("webshare_dc", "webshare_re")]
    assert states == ["closed", "open"]
