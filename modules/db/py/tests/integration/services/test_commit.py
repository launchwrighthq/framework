import time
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


#: A deferred constraint trigger runs at COMMIT, so the commit takes at least this long.
SLOW_COMMIT_S = 0.5


async def test_waits_for_a_slow_commit_of_an_async_connection_without_polling(
    committed_db: CommittedDb,
) -> None:
    bus, seen = bus_with_log()
    async with committed_db.engine.begin() as conn:
        for statement in (
            "CREATE TEMP TABLE slow_commit (id int) ON COMMIT DROP",
            "CREATE OR REPLACE FUNCTION pg_temp.slow_commit() RETURNS trigger LANGUAGE plpgsql"
            f" AS $$ BEGIN PERFORM pg_sleep({SLOW_COMMIT_S}); RETURN NULL; END $$",
            "CREATE CONSTRAINT TRIGGER slow_commit AFTER INSERT ON slow_commit"
            " DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION pg_temp.slow_commit()",
            "INSERT INTO slow_commit VALUES (1)",
        ):
            await conn.execute(sa.text(statement))
        await bus.emit(NOTED, "kept", conn=conn)
        started = time.process_time()
    spent = time.process_time() - started
    await bus.settled()
    # A delivery that polls the transaction burns CPU for the whole commit.
    assert (seen, spent < SLOW_COMMIT_S / 2) == (["kept"], True)
