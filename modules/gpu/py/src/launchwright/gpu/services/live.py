"""The live ``gpu.*`` values of one environment, from module ``config`` or from a test.

A process reads the values before each pass. When the database does not answer, the last read
values stay in force. A process that has read nothing yet gets the error, so it rents nothing.
"""

from __future__ import annotations

import logging
from collections.abc import Mapping
from typing import TYPE_CHECKING, Any, Protocol

from launchwright.kernel import LaunchwrightError

if TYPE_CHECKING:
    from launchwright.config import ConfigReader, ConfigRegistry

PREFIX = "gpu."
LOAD_FAILED = "config.load"

log = logging.getLogger("launchwright.gpu.live")


class LiveSource(Protocol):
    async def values(self) -> Mapping[str, Any]:
        """The saved values by key. A key with no saved value is absent."""
        ...


class StaticLive:
    """Fixed values, for tests. ``current`` can change between two reads."""

    def __init__(self, values: Mapping[str, Any] | None = None) -> None:
        self.current = dict(values or {})

    async def values(self) -> Mapping[str, Any]:
        return dict(self.current)


class ConfigLive:
    """The rows of ``environment`` and the global rows of a ``ConfigReader``."""

    def __init__(self, reader: ConfigReader, environment: str) -> None:
        self.reader = reader
        self.environment = environment
        self._last: Mapping[str, Any] | None = None
        self._stale = False

    async def values(self) -> Mapping[str, Any]:
        try:
            await self.reader.refresh()
        except LaunchwrightError as error:
            if error.code != LOAD_FAILED or self._last is None:
                raise
            if not self._stale:
                log.warning(
                    "gpu.live.stale",
                    extra={"environment": self.environment, "code": error.code},
                )
            self._stale = True
            return self._last
        self._stale = False
        self._last = self._read()
        return self._last

    async def save(self, key: str, value: Any, actor: str, reason: str) -> None:
        """Save one value for this environment, with its author and its reason in the history."""
        await self.reader.set(
            key, value, actor, reason, scope="environment", scope_id=self.environment
        )

    def _read(self) -> dict[str, Any]:
        scope = {"environment": self.environment}
        found: dict[str, Any] = {}
        for key in self.reader.stored_keys(PREFIX):
            row = self.reader.winner(key, scope_ids=scope)
            if row is not None:
                found[key] = row.value
        return found


def gpu_registry() -> ConfigRegistry:
    """The registry of the ``gpu.*`` keys, for a ``ConfigReader`` with no config document. It needs
    the extra ``launchwright-gpu[config]``."""
    from launchwright.config import ConfigRegistry

    from .keys import GPU_KEYS

    return ConfigRegistry(GPU_KEYS)
