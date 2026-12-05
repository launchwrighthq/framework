"""The ``memory`` cache driver: one process, with expiry and a least-recently-used cap."""

from collections import OrderedDict
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from typing import Any

from launchwright.cache.drivers.cache.contract import CACHE_SPEC_VERSION, STORE
from launchwright.cache.services.clock import system_ms
from launchwright.cache.services.codec import check_by, check_ttl, decode, encode, integer_of
from launchwright.kernel import BaseDriver, SectionModel
from pydantic import ConfigDict, Field
from pydantic.alias_generators import to_camel


class MemoryConfig(SectionModel):
    """Config of the ``memory`` driver: ``cache.drivers.memory``."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")

    max_entries: int = Field(default=10_000, gt=0)
    """The most entries the driver keeps. A set beyond it removes the least recently used one."""


@dataclass
class _Entry:
    text: str
    expires_at: float | None


class MemoryCacheDriver(BaseDriver):
    """A cache in process memory."""

    def __init__(
        self, config: Mapping[str, Any] | None = None, now: Callable[[], float] = system_ms
    ) -> None:
        super().__init__("memory", CACHE_SPEC_VERSION, [STORE])
        self.max_entries = MemoryConfig.model_validate(dict(config or {})).max_entries
        self._now = now
        self._entries: OrderedDict[str, _Entry] = OrderedDict()

    def __len__(self) -> int:
        return len(self._entries)

    async def get(self, key: str, default: Any = None) -> Any:
        entry = self._live(key)
        if entry is None:
            return default
        self._entries.move_to_end(key)
        return decode(entry.text)

    async def set(self, key: str, value: Any, ttl_ms: int | None = None) -> None:
        check_ttl(ttl_ms)
        text = encode(value)
        self._put(key, _Entry(text, None if ttl_ms is None else self._now() + ttl_ms))

    async def delete(self, key: str) -> None:
        self._entries.pop(key, None)

    async def delete_prefix(self, prefix: str) -> None:
        for key in [k for k in self._entries if k.startswith(prefix)]:
            del self._entries[key]

    async def incr(self, key: str, by: int = 1, ttl_ms: int | None = None) -> int | None:
        check_by(by)
        check_ttl(ttl_ms)
        entry = self._live(key)
        value = (integer_of(entry.text) if entry else 0) + by
        expires_at = entry.expires_at if entry else None
        if expires_at is None and ttl_ms is not None:
            expires_at = self._now() + ttl_ms
        self._put(key, _Entry(str(value), expires_at))
        return value

    async def close(self) -> None:
        self._entries.clear()

    def _live(self, key: str) -> _Entry | None:
        entry = self._entries.get(key)
        if entry is not None and entry.expires_at is not None and entry.expires_at <= self._now():
            del self._entries[key]
            return None
        return entry

    def _put(self, key: str, entry: _Entry) -> None:
        self._entries[key] = entry
        self._entries.move_to_end(key)
        while len(self._entries) > self.max_entries:
            self._entries.popitem(last=False)
