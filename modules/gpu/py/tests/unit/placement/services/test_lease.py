"""The placement owner lease: one runner of an environment acts."""

from __future__ import annotations

import logging

import pytest
from launchwright.gpu.placement import (
    MemoryLeases,
    PlacementRunner,
    ServiceLoad,
    StaticLoads,
    lease_name,
)

from ....support.fleet import Clock, fleet, plan

LOADS = {"speech.transcribe": ServiceLoad(1, 0, 60.0)}


def test_the_lease_name_holds_the_environment() -> None:
    assert lease_name("prod") == "gpu.placement.prod"
    assert lease_name(None) == "gpu.placement.default"


async def test_only_the_holder_rents_and_a_closed_holder_hands_over(
    caplog: pytest.LogCaptureFixture,
) -> None:
    clock = Clock()
    f = fleet(plan(), clock)
    leases = MemoryLeases()
    first = PlacementRunner(f, StaticLoads(LOADS), f.budget, clock, lease=leases.lease("a"))
    second = PlacementRunner(f, StaticLoads(LOADS), f.budget, clock, lease=leases.lease("b"))
    assert [r.ok for r in await first.run_once()] == [True]
    assert first.owner is True
    with caplog.at_level(logging.INFO, logger="launchwright.gpu.placement"):
        assert await second.run_once() == []
        assert await second.run_once() == []
    assert second.owner is False
    elsewhere = [r for r in caplog.records if "owner_elsewhere" in r.getMessage()]
    assert len(elsewhere) == 1
    assert len(await f.store.hosts()) == 1
    await first.close()
    assert await second.take_lease()
    assert not await first.take_lease()


async def test_environments_hold_their_own_lease() -> None:
    leases = MemoryLeases()
    assert await leases.lease("a", "prod").acquire()
    assert await leases.lease("b", "staging").acquire()
    assert not await leases.lease("c", "prod").acquire()
