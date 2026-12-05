"""The placement owner lease on the test Postgres: one holder per environment."""

from __future__ import annotations

from launchwright.gpu.placement import LeaderPlacementLease


async def test_one_holder_per_environment_and_a_release_hands_over(db_url: str) -> None:
    first = LeaderPlacementLease(db_url, "itest")
    second = LeaderPlacementLease(db_url, "itest")
    other = LeaderPlacementLease(db_url, "itestb")
    try:
        assert await first.acquire()
        assert await first.acquire()
        assert not await second.acquire()
        assert await other.acquire()
        await first.release()
        assert await second.acquire()
    finally:
        for lease in (first, second, other):
            await lease.release()
