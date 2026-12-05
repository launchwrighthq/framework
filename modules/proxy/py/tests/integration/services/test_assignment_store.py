"""The unique live index under two real connections. TS twin:
``ts/tests/integration/services/assignment-store.test.mts``."""

from __future__ import annotations

import asyncio

import sqlalchemy as sa
from launchwright.kernel import LaunchwrightError
from launchwright.testing import FakeClock
from sqlalchemy.ext.asyncio import AsyncEngine

from ...support.pool import TABLES, insert_exit, make_pool, sealed_box

NOW = "2026-11-16T12:00:00+00:00"


async def live_holders(engine: AsyncEngine) -> list[str]:
    a = TABLES.assignments
    async with engine.connect() as conn:
        stmt = sa.select(a.c.holder).where(a.c.released_at.is_(None))
        return list((await conn.execute(stmt)).scalars())


async def test_leaves_one_live_row_for_two_concurrent_assigns_of_one_holder(
    pool_db: AsyncEngine,
) -> None:
    clock, box = FakeClock(NOW), sealed_box()
    for n, ip in (("a", "198.51.100.1"), ("b", "198.51.100.2")):
        await insert_exit(pool_db, box, clock.now(), profile="dc", id=n, country="US", ip=ip)
    pool = make_pool(
        pool_db,
        {"profiles": {"dc": {"driver": "fake"}}, "tasks": {"t": "dc"}},
        box=box,
        clock=clock,
    )
    x, y = await asyncio.gather(pool.assign("h", "t"), pool.assign("h", "t"))
    assert x is not None
    assert y is not None
    assert (await live_holders(pool_db), x.id == y.id) == (["h"], True)


async def test_keeps_max_per_exit_when_two_holders_race_for_the_last_place(
    pool_db: AsyncEngine,
) -> None:
    clock, box = FakeClock(NOW), sealed_box()
    await insert_exit(
        pool_db, box, clock.now(), profile="dc", id="a", country="US", ip="198.51.100.1"
    )
    cfg = {"profiles": {"dc": {"driver": "fake"}}, "tasks": {"t": {"chain": "dc", "maxPerExit": 1}}}
    pool = make_pool(pool_db, cfg, box=box, clock=clock)
    results = await asyncio.gather(
        pool.assign("h1", "t"), pool.assign("h2", "t"), return_exceptions=True
    )
    lost = [r for r in results if isinstance(r, BaseException)]
    assert (len(await live_holders(pool_db)), len(lost)) == (1, 1)
    assert isinstance(lost[0], LaunchwrightError)
    assert lost[0].code in ("proxy.unavailable", "proxy.assign.race")
