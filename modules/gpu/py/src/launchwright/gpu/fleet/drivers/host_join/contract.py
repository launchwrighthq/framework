"""The ``HostJoin`` driver kind.

A host join gives one rented host a way into a private network, where the broker has no public
address. The fleet asks for one key before each ``create``, discards the key of a create that
made no machine, and removes the node of a host after its destroy. A driver never logs a key and
never puts one in an error.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any, Protocol, runtime_checkable

from launchwright.kernel import Driver, LaunchwrightError

HOST_JOIN_SPEC_VERSION = "2"
JOIN_FAILED = "gpu.join.failed"


@dataclass(frozen=True)
class JoinKey:
    """The key of one host and the server that takes it. ``key`` is a secret: the repr leaves
    it out."""

    key: str = field(repr=False)
    server: str
    #: The id of the key at the network, which ``discard`` deletes. None: the network gave none.
    id: str | None = None


def node_name(ref: str) -> str:
    """The node name of a host: ``lw-host-`` and the last 12 letters and digits of its id or of
    its label. A label ends in the last 12 hex digits of the host id, so both give one name."""
    return "lw-host-" + re.sub(r"[^a-z0-9]", "", ref.lower())[-12:]


@runtime_checkable
class HostJoin(Driver, Protocol):
    """A host join. Errors are ``LaunchwrightError`` with the code ``gpu.join.failed``."""

    def key(self, label: str) -> JoinKey | None:
        """A new key for the host ``label``, or None when a host joins nothing. Each call gives
        a key that no other call gave."""
        ...

    def discard(self, key: JoinKey) -> None:
        """Delete a key that no host used. A key that the network no longer holds is no error."""
        ...

    def remove(self, label: str) -> None:
        """Remove the node of the host ``label`` (``node_name``) from the network. A host with no
        node is no error."""
        ...


def join_error(message: str, *, driver: str, **context: Any) -> LaunchwrightError:
    """A ``gpu.join.failed`` error. The message and the context hold no key and no credential."""
    return LaunchwrightError(JOIN_FAILED, message, context={"driver": driver, **context})
