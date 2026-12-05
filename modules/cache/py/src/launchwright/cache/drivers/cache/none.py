"""The ``none`` cache driver: it keeps nothing, but still checks arguments."""

from typing import Any

from launchwright.cache.drivers.cache.contract import CACHE_SPEC_VERSION
from launchwright.cache.services.codec import check_by, check_ttl, encode
from launchwright.kernel import BaseDriver


class NoneCacheDriver(BaseDriver):
    """Every get is a miss and incr returns None."""

    def __init__(self) -> None:
        super().__init__("none", CACHE_SPEC_VERSION, [])

    async def get(self, key: str, default: Any = None) -> Any:
        return default

    async def set(self, key: str, value: Any, ttl_ms: int | None = None) -> None:
        check_ttl(ttl_ms)
        encode(value)

    async def delete(self, key: str) -> None:
        return None

    async def delete_prefix(self, prefix: str) -> None:
        return None

    async def incr(self, key: str, by: int = 1, ttl_ms: int | None = None) -> int | None:
        check_by(by)
        check_ttl(ttl_ms)
        return None

    async def close(self) -> None:
        return None
