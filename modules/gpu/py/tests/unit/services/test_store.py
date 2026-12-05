"""The strike rows of the memory fleet store."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from launchwright.gpu import MemoryFleetStore, StrikeRecord

NOW = datetime(2026, 11, 11, 8, 0, tzinfo=UTC)


def strike(strike_id: str, at: datetime, **changes: object) -> StrikeRecord:
    base = StrikeRecord(
        id=strike_id, provider="vast", machine="12", reason="no beat", at=at, owner="7"
    )
    return StrikeRecord(**{**base.__dict__, **changes})


async def test_leaves_one_row_when_the_same_strike_is_written_twice() -> None:
    store = MemoryFleetStore()
    await store.add_strike(strike("h1", NOW))
    await store.add_strike(strike("h1", NOW + timedelta(minutes=1), reason="slow start"))
    assert await store.strikes(NOW) == [strike("h1", NOW)]


async def test_lists_the_open_strikes_at_or_after_a_time() -> None:
    store = MemoryFleetStore()
    await store.add_strike(strike("h1", NOW - timedelta(seconds=1)))
    await store.add_strike(strike("h2", NOW + timedelta(minutes=1), note="slow disk"))
    await store.add_strike(strike("h3", NOW, owner=None))
    await store.add_strike(strike("h4", NOW, cleared_at=NOW))
    assert await store.strikes(NOW) == [
        strike("h3", NOW, owner=None),
        strike("h2", NOW + timedelta(minutes=1), note="slow disk"),
    ]


async def test_clears_every_open_strike_of_one_machine() -> None:
    store = MemoryFleetStore()
    later = NOW + timedelta(hours=1)
    await store.add_strike(strike("h1", NOW))
    await store.add_strike(strike("h2", NOW))
    await store.add_strike(strike("h3", NOW, machine="13"))
    await store.add_strike(strike("h4", NOW, provider="other"))
    assert await store.clear_strikes("vast", "12", later) == 2
    assert await store.clear_strikes("vast", "12", later) == 0
    assert [s.id for s in await store.strikes(NOW)] == ["h3", "h4"]
