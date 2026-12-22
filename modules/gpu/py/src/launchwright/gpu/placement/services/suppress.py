"""Rent suppression: a pool whose recent rents failed again and again rents nothing for a while.

A failed rent is a host that ended before it registered: a create that the provider refused for
another reason than capacity, a machine that the provider reported dead, or a host that the
watchdog reaper ended because it never beat. A host that registered and was not ready at its
ready deadline is a failed rent too. A capacity refusal and a release on purpose (a stop, a
budget cap) say nothing about the pool, and every other host that registered ends the run of
failures.

The rule reads the host rows of the store, so every control replica and every restart computes
the same answer, and no state stays in a process.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import datetime, timedelta

from ...services.errors import CAPACITY, NO_OFFER
from ...services.store import HostRecord

#: The error code of a rent that the suppression holds back.
SUPPRESSED = "gpu.placement.rent_suppressed"
#: The ``release_reason`` prefix of a host whose create failed (``Fleet._create``).
CREATE_FAILED = "create failed: "
#: The end of that reason when the provider may have made a machine.
UNCERTAIN = " (uncertain)"
#: The ``release_reason`` of a host whose machine the provider reported dead (``Fleet.reap``).
PROVIDER_DEAD = "provider dead"
#: The ``release_reason`` of a host that ``reap_silent`` ended.
NO_BEAT = "watchdog: no broker beat"
#: The ``release_reason`` of a host that beat and was not ready at its ready deadline.
SLOW_START = "watchdog: slow start"
#: A create refusal with one of these codes is no failure of the pool.
NEUTRAL_CODES = (CAPACITY, NO_OFFER)


@dataclass(frozen=True)
class SuppressRules:
    """``failures`` failed rents in a row, all created in the last ``window_seconds``, stop the
    rents of the pool until ``suppress_seconds`` after the newest failure. 0 failures: never."""

    failures: int = 3
    window_seconds: float = 3600.0
    suppress_seconds: float = 900.0


@dataclass(frozen=True)
class Suppression:
    pool: str
    failures: int
    until: datetime


def uncertain_create(host: HostRecord) -> bool:
    """True for a live host whose create failed and may have made a machine. It counts under the
    limits until ``Fleet.reap`` finds the machine by its label, or finds none."""
    reason = host.release_reason or ""
    return host.live and host.machine_id is None and reason.startswith(CREATE_FAILED)


def rent_failed(host: HostRecord) -> bool:
    """True for a host that ended before it registered, for a reason of the pool or machine, for a
    host that ended at its ready deadline, and for an uncertain create."""
    if host.live and not uncertain_create(host):
        return False
    reason = host.release_reason or ""
    if reason == SLOW_START:
        return True
    if host.registered_at is not None:
        return False
    if reason.startswith(CREATE_FAILED):
        code = reason.removeprefix(CREATE_FAILED).split(" ", 1)[0]
        return code not in NEUTRAL_CODES
    return reason in (PROVIDER_DEAD, NO_BEAT)


def _streak(rows: Iterable[HostRecord]) -> list[HostRecord]:
    """The failed rents since the newest host that registered and did not fail, newest first."""
    failed: list[HostRecord] = []
    for host in rows:
        if rent_failed(host):
            failed.append(host)
        elif host.registered_at is not None:
            break
    return failed


def suppressions(
    hosts: Iterable[HostRecord], now: datetime, rules: SuppressRules
) -> Mapping[str, Suppression]:
    """The pools that rent nothing at ``now``. ``hosts`` are the hosts of the window, any state."""
    if rules.failures < 1:
        return {}
    since = now - timedelta(seconds=rules.window_seconds)
    by_pool: dict[str, list[HostRecord]] = {}
    for host in sorted(hosts, key=lambda h: (h.created_at, h.id), reverse=True):
        if host.created_at >= since:
            by_pool.setdefault(host.pool, []).append(host)
    found: dict[str, Suppression] = {}
    for pool, rows in by_pool.items():
        failed = _streak(rows)
        if len(failed) < rules.failures:
            continue
        last = max(h.released_at or h.created_at for h in failed)
        until = last + timedelta(seconds=rules.suppress_seconds)
        if now < until:
            found[pool] = Suppression(pool, len(failed), until)
    return found
