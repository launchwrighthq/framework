"""The spend of a day, with the rules of ``budget.py`` for owned, unpriced and silent hosts."""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import datetime

from ...cost.services.cost import cost_minor, overlap_seconds
from ...services.store import HostRecord


@dataclass(frozen=True)
class Bill:
    """The cost of one host in a window. ``amount_minor`` is None when the host has no price and
    no other host of its currency has one."""

    host: HostRecord
    amount_minor: int | None
    guessed: bool = False


@dataclass(frozen=True)
class DaySpend:
    spent: Mapping[str, int]
    guessed: int
    blind_currencies: tuple[str, ...]
    blind: int
    silent: int


def bills(
    hosts: Iterable[HostRecord], since: datetime, now: datetime
) -> tuple[list[Bill], dict[str, int]]:
    """One bill per host with time inside ``[since, now)``, and the highest price per currency."""
    spans = [(h, overlap_seconds(h.created_at, h.released_at or now, since, now)) for h in hosts]
    billed = [(host, seconds) for host, seconds in spans if seconds > 0]
    highest: dict[str, int] = {}
    for host, _ in billed:
        if host.price_minor > 0:
            highest[host.currency] = max(highest.get(host.currency, 0), host.price_minor)
    found: list[Bill] = []
    for host, seconds in billed:
        if host.price_minor > 0:
            found.append(Bill(host, cost_minor(host.price_minor, seconds)))
        elif host.currency in highest:
            found.append(Bill(host, cost_minor(highest[host.currency], seconds), guessed=True))
        else:
            found.append(Bill(host, None))
    return found, highest


def day_spend(
    hosts: Iterable[HostRecord],
    since: datetime,
    now: datetime,
    owned: Iterable[str] = (),
) -> DaySpend:
    """The spend per currency of the host spans inside ``[since, now)``. An owned host is free."""
    owned_set = set(owned)
    billed, _ = bills((h for h in hosts if h.provider not in owned_set), since, now)
    spent: dict[str, int] = defaultdict(int)
    for bill in billed:
        if bill.amount_minor is not None:
            spent[bill.host.currency] += bill.amount_minor
    blind = [bill.host.currency for bill in billed if bill.amount_minor is None]
    return DaySpend(
        dict(spent),
        sum(bill.guessed for bill in billed),
        tuple(sorted(set(blind))),
        len(blind),
        sum(bill.host.registered_at is None for bill in billed),
    )
