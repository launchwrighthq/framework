from typing import Any

import pytest
import sqlalchemy as sa
from launchwright.db.testing import CommittedDb
from launchwright.kernel import EventBus, EventDef, define_event
from sqlalchemy.ext.asyncio import AsyncSession

NOTED: EventDef[str] = define_event("notes.noted")


class Stop(Exception):
    """The caller rolls its transaction back."""


def bus_with_log() -> tuple[EventBus, list[Any]]:
    bus = EventBus()
    seen: list[Any] = []
    bus.on(NOTED, seen.append)
    return bus, seen


async def test_delivers_after_the_commit_of_an_async_connection(
    committed_db: CommittedDb,
) -> None:
    bus, seen = bus_with_log()
    async with committed_db.engine.begin() as conn:
        await conn.execute(sa.text("select 1"))
        await bus.emit(NOTED, "kept", conn=conn)
        assert seen == []
    await bus.settled()
    assert seen == ["kept"]


async def test_drops_the_event_of_an_async_connection_that_rolls_back(
    committed_db: CommittedDb,
) -> None:
    bus, seen = bus_with_log()

    async def emit_then_stop() -> None:
        async with committed_db.engine.begin() as conn:
            await bus.emit(NOTED, "dropped", conn=conn)
            raise Stop

    with pytest.raises(Stop):
        await emit_then_stop()
    await bus.settled()
    assert seen == []


async def test_delivers_after_the_commit_of_an_async_session(committed_db: CommittedDb) -> None:
    bus, seen = bus_with_log()
    async with AsyncSession(committed_db.engine) as s, s.begin():
        await s.execute(sa.text("select 1"))
        await bus.emit(NOTED, "kept", conn=s)
        assert seen == []
    await bus.settled()
    assert seen == ["kept"]


async def test_drops_the_event_of_an_async_session_that_rolls_back(
    committed_db: CommittedDb,
) -> None:
    bus, seen = bus_with_log()

    async def emit_then_stop() -> None:
        async with AsyncSession(committed_db.engine) as s, s.begin():
            await s.execute(sa.text("select 1"))
            await bus.emit(NOTED, "dropped", conn=s)
            raise Stop

    with pytest.raises(Stop):
        await emit_then_stop()
    await bus.settled()
    assert seen == []


async def test_delivers_at_once_on_a_connection_without_a_transaction(
    committed_db: CommittedDb,
) -> None:
    bus, seen = bus_with_log()
    async with committed_db.engine.connect() as conn:
        await bus.emit(NOTED, "now", conn=conn)
        assert seen == ["now"]
