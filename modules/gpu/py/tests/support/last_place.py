"""Two rents at the same time under a limit of one GPU."""

from __future__ import annotations

from collections.abc import Coroutine
from typing import Any

from launchwright.gpu import FleetStore, HostRecord
from launchwright.gpu.budget import Candidate, Limit, LimitRefusal, LimitSet, measure, refuse

from .environments import NOW, host

LIMITS = LimitSet(Limit(max_gpus=1))


def _check(hosts: list[HostRecord]) -> LimitRefusal | None:
    want = Candidate("video", "rtx-4090", "vast", 1, 95, "USD")
    return refuse(LIMITS, measure(hosts, NOW), want)


def rents_for_the_last_place(
    *stores: FleetStore,
) -> list[Coroutine[Any, Any, LimitRefusal | None]]:
    """One checked rent per store, not started yet."""
    return [store.add_host_checked(host(f"h{n}"), _check) for n, store in enumerate(stores)]
