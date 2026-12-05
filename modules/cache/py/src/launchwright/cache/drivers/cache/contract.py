"""The cache driver interface. The TS twin is ``drivers/cache/contract.mts``."""

from typing import Any, Protocol, runtime_checkable

from launchwright.kernel import Driver

CACHE_SPEC_VERSION = "1"
"""The version of the CacheDriver interface. A breaking change bumps it."""

STORE = "store"
"""Capability: the driver keeps values. The ``none`` driver does not."""

SHARED = "shared"
"""Capability: other processes see the same values (for example Redis)."""


@runtime_checkable
class CacheDriver(Driver, Protocol):
    """A cache driver. Values pass as JSON, so ``get`` returns a copy.

    ``ttl_ms`` is a positive integer of milliseconds. A key without ``ttl_ms`` does not expire.
    A driver raises ``LaunchwrightError("cache.invalid")`` for a value or argument that it
    cannot take, and any other error for an outage. The manager turns an outage into a miss.
    """

    async def get(self, key: str, default: Any = None) -> Any:
        """Return the value of ``key``, or ``default`` for a miss."""
        ...

    async def set(self, key: str, value: Any, ttl_ms: int | None = None) -> None:
        """Store ``value``. Without ``ttl_ms``, an earlier expiry of the key is removed."""
        ...

    async def delete(self, key: str) -> None:
        """Remove ``key``. A missing key is not an error. TS calls this ``del``."""
        ...

    async def delete_prefix(self, prefix: str) -> None:
        """Remove every key that starts with ``prefix``. Glob characters are literal."""
        ...

    async def incr(self, key: str, by: int = 1, ttl_ms: int | None = None) -> int | None:
        """Add ``by`` to the integer at ``key`` and return the new value.

        A missing key starts at 0. ``ttl_ms`` sets the expiry only when the key has none.
        Return None when the driver keeps no values (``none``) or the cache is unavailable.
        """
        ...

    async def close(self) -> None:
        """Release connections."""
        ...
