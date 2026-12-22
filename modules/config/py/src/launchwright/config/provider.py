"""The dishka provider of launchwright-config."""

import asyncio
import contextlib
import socket
from collections.abc import AsyncIterator, Iterable
from typing import Any, ClassVar

from dishka import Scope, provide
from launchwright.config.services.listen import listen
from launchwright.config.services.reader import ConfigReader, load_config_document
from launchwright.config.services.registry import ConfigDocEntry, with_code_keys
from launchwright.config.settings import ConfigSettings
from launchwright.kernel import BootContext, BootError, Clock, LaunchwrightError, Provider
from sqlalchemy.ext.asyncio import AsyncEngine

_BOOT_KEYS = {
    "config.load": "config.table",
    "config.precedence.invalid": "config.precedence",
    "config.scope.invalid": "config.scopes",
    "config.channel": "config.channel",
}
"""The setting that a boot error names, by error code. Another code names the document."""


class ConfigProvider(Provider):
    """Provides a loaded ``ConfigReader`` at APP scope. Background tasks keep it fresh: the
    interval refresh, and with ``config.listen`` a ``LISTEN`` on the config channel.

    It needs the ``AsyncEngine`` of ``DbProvider``. ``keys`` adds the keys and key families
    that Python code declares with ``config_key`` to the keys of the document. A key that the
    document holds too keeps its ``fallback``, ``check`` and ``parts`` (``with_code_keys``). A
    ``SyncContainer`` resolves the settings and the reader at start (``eager``), so a bad
    section, a missing document or a missing table fails there.
    """

    name = "config"
    requires = ("db",)
    section = "config"
    settings_model = ConfigSettings
    scope = Scope.APP
    eager: ClassVar[tuple[Any, ...]] = (ConfigSettings, ConfigReader)

    def __init__(self, keys: Iterable[ConfigDocEntry] = ()) -> None:
        super().__init__()
        self._keys = tuple(keys)

    @provide
    async def reader(
        self, settings: ConfigSettings, engine: AsyncEngine, clock: Clock, boot: BootContext
    ) -> AsyncIterator[ConfigReader]:
        try:
            registry = with_code_keys(load_config_document(settings.document), self._keys)
            reader = ConfigReader(
                engine,
                registry,
                machine_id=settings.machine_id or socket.gethostname(),
                environment=settings.environment or boot.env,
                table=settings.table,
                audit_table=settings.audit_table,
                channel=settings.channel,
                scopes=settings.scopes,
                precedence=settings.precedence,
                clock=clock,
            )
            await reader.refresh()
        except LaunchwrightError as error:
            key = _BOOT_KEYS.get(error.code, "config.document")
            raise BootError(error.code, error.message, module="config", key=key) from error
        tasks: list[asyncio.Task[None]] = []
        if settings.interval_seconds > 0:
            tasks.append(asyncio.create_task(reader.run(settings.interval_seconds)))
        if settings.listen:
            tasks.append(asyncio.create_task(listen(reader)))
        yield reader
        for task in tasks:
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await task
