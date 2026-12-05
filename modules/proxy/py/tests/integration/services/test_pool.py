"""``ProxyPool`` faults, probes, sessions and secrets on the test Postgres. TS twin:
``ts/tests/integration/services/pool.test.mts``."""

from __future__ import annotations

import json
import re
from typing import Any

import pytest
import sqlalchemy as sa
from launchwright.kernel import LaunchwrightError
from launchwright.proxy import (
    FakeProxyProvider,
    ProbeResult,
    ProxyFault,
    ProxyPool,
    WebshareProxyProvider,
)
from launchwright.proxy.testing.recorded import override, recorded
from launchwright.testing import FakeClock
from sqlalchemy.ext.asyncio import AsyncEngine

from ...support.pool import (
    TABLES,
    fixture,
    history,
    insert_exit,
    make_pool,
    sealed_box,
    sink_logger,
)

NOW = "2026-11-16T12:00:00+00:00"
GATEWAY = fixture("routes", "gateway.json")


async def two_exits(engine: AsyncEngine, box: Any, clock: FakeClock, a: str, b: str) -> None:
    now = clock.now()
    await insert_exit(engine, box, now, profile=a, id="a", country="US", ip="198.51.100.1")
    await insert_exit(engine, box, now, profile=b, id="b", country="US", ip="203.0.113.1")


async def test_bans_the_exit_for_the_task_on_a_session_report(pool_db: AsyncEngine) -> None:
    clock, box = FakeClock(NOW), sealed_box()
    cfg = {"profiles": {"dc": {"driver": "fake"}}, "tasks": {"providers": "dc", "monitor": "dc"}}
    pool = make_pool(pool_db, cfg, box=box, clock=clock)
    await two_exits(pool_db, box, clock, "dc", "dc")
    first = await pool.assign("h", "providers")
    assert first is not None
    assert first.exit_id == "dc:a"
    await pool.report(first, "SESSION", reason="the service refused the address")
    assert await history(pool_db, "h") == ["banned"]
    again = await pool.assign("h", "providers")
    other = await pool.assign("x", "monitor")
    assert (again and again.exit_id, other and other.exit_id) == ("dc:b", "dc:a")


async def test_opens_only_the_breaker_of_the_profile_on_a_provider_report(
    pool_db: AsyncEngine,
) -> None:
    clock, box = FakeClock(NOW), sealed_box()
    cfg = {
        "profiles": {"dc": {"driver": "fake"}, "re": {"driver": "fake"}},
        "tasks": {"t": "dc|re"},
    }
    pool = make_pool(pool_db, cfg, box=box, clock=clock)
    await two_exits(pool_db, box, clock, "dc", "re")
    held = await pool.assign("h", "t")
    assert held is not None
    await pool.report(held, "PROVIDER", reason="account refused")
    states = (await pool.breaker.state("dc"), await pool.breaker.state("re"))
    kept, moved = await pool.assign("h", "t"), await pool.assign("h2", "t")
    assert (states, kept and kept.exit_id, moved and moved.exit_id) == (
        ("open", "closed"),
        "dc:a",
        "re:b",
    )
    with pytest.raises(ProxyFault) as caught:
        await pool.check(held)
    assert caught.value.code == "proxy.provider.open"


async def test_names_each_profile_and_its_reason_when_no_exit_is_free(
    pool_db: AsyncEngine,
) -> None:
    cfg = {
        "profiles": {"dc": {"driver": "fake"}, "re": {"driver": "fake"}},
        "tasks": {"t": "dc|re"},
        "defaultCountry": "US",
    }
    pool = make_pool(pool_db, cfg, clock=FakeClock(NOW))
    await pool.breaker.report("re", "PROVIDER")
    with pytest.raises(ProxyFault) as caught:
        await pool.assign("h", "t")
    attempts = caught.value.context["attempts"]
    assert [(a["profile"], a["outcome"]) for a in attempts] == [("re", "blocked"), ("dc", "empty")]
    assert attempts[1]["reason"] == "no free exit in US or a near country"


async def test_writes_the_exit_address_and_country_of_a_passing_probe(
    pool_db: AsyncEngine,
) -> None:
    clock, box = FakeClock(NOW), sealed_box()
    pool = make_pool(
        pool_db,
        {"profiles": {"dc": {"driver": "fake"}}, "tasks": {"t": "dc"}},
        box=box,
        clock=clock,
    )
    await insert_exit(
        pool_db, box, clock.now(), profile="dc", id="a", country="US", ip="198.51.100.1"
    )
    seen = ProbeResult(True, exit_ip="192.0.2.200", country="NL")
    fake = pool.profiles.get("dc")
    assert isinstance(fake, FakeProxyProvider)
    fake.set_probe(None, seen)
    a = await pool.assign("h", "t")
    assert a is not None
    assert await pool.probe(a) == seen
    e = TABLES.exits
    async with pool_db.connect() as conn:
        row = (await conn.execute(sa.select(e).where(e.c.id == "dc:a"))).mappings().one()
    assert (row["exit_ip"], row["country"], row["revision"]) == ("192.0.2.200", "NL", 2)


async def test_mints_one_session_row_per_holder_with_the_session_end(
    pool_db: AsyncEngine,
) -> None:
    clock = FakeClock(NOW)
    ipr = {"driver": "iproyal", **GATEWAY["iproyal"], "sessionTtlMinutes": "30"}
    pool = make_pool(pool_db, {"profiles": {"ipr": ipr}, "tasks": {"t": "ipr"}}, clock=clock)
    one = await pool.assign("h1", "t", country="de")
    two = await pool.assign("h2", "t", country="de")
    assert one is not None
    assert two is not None
    end = clock.timestamp() + 30 * 60 - 10
    assert [
        (a.profile, a.exit.country, a.expires_at and a.expires_at.timestamp()) for a in (one, two)
    ] == [
        ("ipr", "DE", end),
        ("ipr", "DE", end),
    ]
    assert one.exit_id != two.exit_id
    e = TABLES.exits
    async with pool_db.connect() as conn:
        rows = (await conn.execute(sa.select(e.c.id, e.c.driver).order_by(e.c.id))).all()
    assert sorted((r.id, r.driver) for r in rows) == sorted(
        (x.exit_id, "iproyal") for x in (one, two)
    )


async def test_keeps_every_password_and_api_key_out_of_logs_errors_and_status(
    pool_db: AsyncEngine,
) -> None:
    plans = fixture("routes", "webshare-plans.json")
    client, router = recorded(plans["routes"])
    override(router, "GET", plans["refused"]["url"], plans["refused"])
    log, sink = sink_logger("test.proxy.secrets")
    pool: ProxyPool = make_pool(
        pool_db,
        {"profiles": plans["profiles"], "tasks": {"t": "webshare_dc"}},
        clock=FakeClock(NOW),
        logger=log,
    )
    pool.profiles.extend(
        "webshare",
        lambda cfg, *, profile, now: WebshareProxyProvider(cfg, profile=profile, client=client),
    )
    await pool.sync()
    a = await pool.assign("h", "t", country="US")
    assert a is not None
    password = a.exit.secret()
    await pool.report(a, "SESSION", reason=f"refused through {a.exit.url()} with {password}")
    errors: list[LaunchwrightError] = []
    for run in (
        lambda: pool.assign("h", "t", country="US"),
        lambda: pool.sync("webshare_re"),
        lambda: pool.assign("x", "missing"),
    ):
        try:
            await run()
        except LaunchwrightError as e:
            errors.append(e)
    status = [repr(s) for s in await pool.status()]
    texts = [
        *sink.texts(),
        *status,
        repr(a),
        *(json.dumps([e.message, e.context, repr(e)], default=str) for e in errors),
    ]
    secrets = [plans["profiles"]["webshare_dc"]["apiKey"]] + [
        item["password"] for r in plans["routes"] for item in r["body"]["results"]
    ]
    assert [t for t in texts if any(s in t for s in secrets)] == []
    assert any("proxy.fault" in t for t in sink.texts())
    assert [s for s in status if re.search(r"\d+\.\d+\.\d+\.\d+", s)] == []
