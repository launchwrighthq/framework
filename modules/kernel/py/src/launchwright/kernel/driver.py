"""The driver interface: a small core plus named capabilities."""

from collections.abc import Iterable
from typing import Protocol, runtime_checkable


@runtime_checkable
class Driver(Protocol):
    """A driver of one kind, for example a mail transport.

    A driver may set ``allows_replica_local = True`` when it is a deliberate per-replica cache: each
    replica may hold its own copy, and a stale copy changes no answer. A deployed environment then
    accepts it even when its name is in ``kernel.localDrivers``. ``BaseDriver`` sets
    ``False``.
    """

    name: str
    spec_version: str
    capabilities: frozenset[str]

    def supports(self, cap: str) -> bool: ...


class BaseDriver:
    """A base class that implements ``Driver``."""

    allows_replica_local: bool = False

    def __init__(self, name: str, spec_version: str, capabilities: Iterable[str]) -> None:
        self.name = name
        self.spec_version = spec_version
        self.capabilities = frozenset(capabilities)

    def supports(self, cap: str) -> bool:
        return cap in self.capabilities
