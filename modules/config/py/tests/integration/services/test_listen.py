"""The Python reader refreshes a key at each NOTIFY on the config channel."""

import asyncio
import contextlib
import uuid
from collections.abc import AsyncIterator

import pytest
from launchwright.config import ConfigReader, ConfigRegistry, config_key, listen
from sqlalchemy.ext.asyncio import AsyncEngine

KEY = "quota.daily_exports"
EXPORTS = config_key(KEY, {"type": "integer", "minimum": 0}, "Most exports per day", default=10)


def make_reader(engine: AsyncEngine, table: str, audit: str, channel: str) -> ConfigReader:
    return ConfigReader(
        engine,
        ConfigRegistry([EXPORTS]),
        machine_id="m1",
        table=table,
        audit_table=audit,
        channel=channel,
    )


@pytest.fixture
def channel() -> str:
    return f"lwcfg_{uuid.uuid4().hex[:12]}"


@pytest.fixture
async def listening(
    engine: AsyncEngine, table: str, audit: str, channel: str
) -> AsyncIterator[ConfigReader]:
    """A reader whose LISTEN task runs. The fixture waits until the LISTEN is open."""
    reader = make_reader(engine, table, audit, channel)
    started = asyncio.Event()
    task = asyncio.create_task(listen(reader, started=started))
    await asyncio.wait_for(started.wait(), 30)
    yield reader
    task.cancel()
    with contextlib.suppress(asyncio.CancelledError):
        await task


async def changed(reader: ConfigReader, want: int) -> int:
    """The value of ``KEY`` once the reader holds ``want``. The loop yields to the LISTEN task."""
    while reader.get(KEY) != want:
        await asyncio.sleep(0)
    return int(reader.get(KEY))


async def test_updates_a_key_when_another_process_notifies_it(
    listening: ConfigReader, engine: AsyncEngine, table: str, audit: str, channel: str
) -> None:
    other = make_reader(engine, table, audit, channel)
    await other.set(KEY, 25, "ops", "raise the cap")
    assert await asyncio.wait_for(changed(listening, 25), 30) == 25
    await other.reset(KEY, "ops", "back")
    assert await asyncio.wait_for(changed(listening, 10), 30) == 10
