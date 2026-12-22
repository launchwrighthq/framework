"""The host rows and the machines of one environment.

A store with an environment holds only the rows of it. A store without one can hold the rows of
several fleets, so there the label decides: ``<own prefix><pool of the row>-<12 hex>``.
"""

from __future__ import annotations

import re
from collections.abc import Collection, Iterable

from ...services.store import FleetStore, HostRecord
from ...settings import FleetSettings

#: The end of a host label: the last 12 hex digits of the host id.
LABEL_TAIL = re.compile(r"^[0-9a-f]{12}$")


def label_of_pool(label: str, prefix: str, pool: str) -> bool:
    """True for ``<prefix><pool>-<12 hex>``."""
    start = f"{prefix}{pool}-"
    return label.startswith(start) and bool(LABEL_TAIL.match(label.removeprefix(start)))


def label_of_plan(label: str, prefix: str, pools: Collection[str]) -> bool:
    """True for a label of one of ``pools``. The prefix ``lw-dev-`` alone also starts a label of
    the environment ``dev-laptop``, so the pool must match."""
    if not label.startswith(prefix):
        return False
    pool, _, tail = label.removeprefix(prefix).rpartition("-")
    return pool in pools and bool(LABEL_TAIL.match(tail))


class OwnRows:
    """Picks the rows of the environment of ``settings`` from ``store``."""

    def __init__(self, store: FleetStore, settings: FleetSettings) -> None:
        self.store = store
        self.settings = settings

    def labelled(self, rows: Iterable[HostRecord]) -> list[HostRecord]:
        """The rows that an operator command may end: each row of a named store, else the rows
        with an own label."""
        if self.store.environment is not None:
            return list(rows)
        prefix = self.settings.own_prefix
        return [h for h in rows if label_of_pool(h.label, prefix, h.pool)]

    def planned(self, rows: Iterable[HostRecord]) -> list[HostRecord]:
        """The rows that count for the plan and the limits. A fleet with no environment at all
        counts each row of its store."""
        if self.store.environment is None and self.settings.environment is None:
            return list(rows)
        return self.labelled(rows)
