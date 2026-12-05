"""``LISTEN`` on the config channel: each NOTIFY of a key refreshes that key.

The TS ``ConfigService`` and every writer send ``pg_notify(<channel>, <key>)`` at commit, so a
Python process sees a change from any process at once. The interval refresh stays as the safety
net for a lost connection.
"""

from __future__ import annotations

import asyncio
import logging
from typing import TYPE_CHECKING, Any

import sqlalchemy as sa
from launchwright.kernel import LaunchwrightError, message_of

if TYPE_CHECKING:
    from launchwright.config.services.reader import ConfigReader

_log = logging.getLogger("launchwright.config")


async def listen_once(reader: ConfigReader, started: asyncio.Event | None = None) -> None:
    """Hold one connection with ``LISTEN <channel>`` and refresh each notified key.

    It refreshes every key once after the ``LISTEN``, so a change between the boot refresh and
    the ``LISTEN`` is not lost. ``started`` is set at that point. It returns when the server
    closes the stream and raises when the connection fails. At the end it closes the connection,
    so the pool never gets a connection that still listens.
    """
    channel = reader.tables.channel
    engine = reader.engine
    async with engine.connect() as conn:
        try:
            listening = await conn.execution_options(isolation_level="AUTOCOMMIT")
            await listening.exec_driver_sql(f"LISTEN {channel}")
            raw = await listening.get_raw_connection()
            driver: Any = raw.driver_connection
            await reader.refresh()
            if started is not None:
                started.set()
            async for note in driver.notifies():
                await reader.refresh_key(note.payload)
        finally:
            await conn.invalidate()


async def listen(
    reader: ConfigReader, *, retry_seconds: float = 5.0, started: asyncio.Event | None = None
) -> None:
    """Run ``listen_once`` until cancelled. A lost connection logs a warning, and the reader
    opens a new one after ``retry_seconds``."""
    driver_error: type[BaseException] = reader.engine.dialect.loaded_dbapi.Error
    while True:
        try:
            await listen_once(reader, started)
        except (sa.exc.SQLAlchemyError, OSError, LaunchwrightError, driver_error) as error:
            _log.warning(
                "config: LISTEN failed, the interval refresh goes on",
                extra={"channel": reader.tables.channel, "error": message_of(error)},
            )
        await reader.clock.sleep(retry_seconds)
