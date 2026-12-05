"""The store driver interface, read side. The TS twin is ``drivers/store/contract.mts``."""

from typing import Protocol, runtime_checkable

from launchwright.kernel import Driver

STORE_SPEC_VERSION = "1"
"""The version of the store driver interface. A breaking change bumps it."""

WRITE = "write"
"""Capability: the store has ``set``. No Python driver has it: the TS side writes."""

LIST = "list"
"""Capability: the store has ``list``."""

WRITE_ONLY = "writeOnly"
"""Capability: the store never returns a value (GitHub Actions secrets, TS only)."""

STORE_CAPABILITIES = (WRITE, LIST, WRITE_ONLY)


@runtime_checkable
class SecretsDriver(Driver, Protocol):
    """A secret store. A driver never logs or prints a value, and an error names the key."""

    async def get(self, key: str) -> str | None:
        """The value of ``key``, or None when the store has no such key."""
        ...

    async def list(self, prefix: str) -> list[str]:
        """The keys that start with ``prefix``, sorted. Present with the capability ``list``."""
        ...

    async def close(self) -> None:
        """Release the HTTP client of the driver, when it has one."""
        ...
