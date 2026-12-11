"""The ``HostJoin`` driver kind.

A host join gives one rented host a way into a private network, where the broker has no public
address. The fleet asks for one key before each ``create``. A driver never logs a key and never
puts one in an error.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Protocol, runtime_checkable

from launchwright.kernel import Driver, LaunchwrightError

HOST_JOIN_SPEC_VERSION = "1"
JOIN_FAILED = "gpu.join.failed"


@dataclass(frozen=True)
class JoinKey:
    """The key of one host and the server that takes it. ``key`` is a secret: the repr leaves
    it out."""

    key: str = field(repr=False)
    server: str


@runtime_checkable
class HostJoin(Driver, Protocol):
    """A host join. Errors are ``LaunchwrightError`` with the code ``gpu.join.failed``."""

    def key(self, label: str) -> JoinKey | None:
        """A new key for the host ``label``, or None when a host joins nothing. Each call gives
        a key that no other call gave."""
        ...


def join_error(message: str, *, driver: str, **context: Any) -> LaunchwrightError:
    """A ``gpu.join.failed`` error. The message and the context hold no key and no credential."""
    return LaunchwrightError(JOIN_FAILED, message, context={"driver": driver, **context})
