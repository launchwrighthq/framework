"""The daily budget: the machine cost since 00:00 UTC per currency, against a cap.

``Budget.check`` reads the spend of every host span
inside the UTC day. When the spend of a currency reaches its cap, the state is ``over``:

- ``Fleet.rent`` raises ``gpu.budget.over``, so no path rents a host;
- ``reconcile`` returns no ``Rent`` and one ``StopAll`` with a ``Release`` per live host.

The stop lifts by itself at the next UTC day, when the spend starts at zero again.

Gaps in the price never hide spend:

- an unpriced host (a price of 0 at a provider that ``budget.owned`` does not name) bills at the
  highest price of the day's priced hosts in its currency; with no such price, one unpriced host
  puts its currency over the cap;
- a silent host (one that never registered with the broker) bills from its rent time like any
  other host, and the state counts it, so a fleet of hosts that never boot still reaches the cap;
- a host of an owned provider costs nothing.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass, field
from datetime import UTC, datetime

from launchwright.kernel import LaunchwrightError

from ...cost.services.cost import CostMeter, cost_minor, now_utc, overlap_seconds
from ...services.store import HostRecord


def day_start(now: datetime) -> datetime:
    return now.astimezone(UTC).replace(hour=0, minute=0, second=0, microsecond=0)


@dataclass(frozen=True)
class BudgetState:
    """``spent`` and ``caps`` map a currency to minor units. ``over`` names the currencies at
    or above their cap."""

    since: datetime
    spent: Mapping[str, int] = field(default_factory=dict)
    caps: Mapping[str, int] = field(default_factory=dict)
    over: tuple[str, ...] = ()
    #: Unpriced hosts billed at the highest known price of their currency.
    guessed: int = 0
    #: Unpriced hosts with no known price in their currency: each one is over the cap.
    blind: int = 0
    #: Hosts that never registered and still bill.
    silent: int = 0

    @property
    def stopped(self) -> bool:
        return bool(self.over)

    def line(self) -> str:
        parts = [
            f"{currency} {self.spent.get(currency, 0)} of {cap}"
            for currency, cap in sorted(self.caps.items())
        ]
        state = "over the cap" if self.over else "under the cap"
        caps = ", ".join(parts) or "no cap"
        notes = [
            f", {count} {what}"
            for count, what in (
                (self.silent, "host(s) that never registered"),
                (self.guessed, "unpriced host(s) at the highest known price"),
                (self.blind, "unpriced host(s) with no known price, so over"),
            )
            if count
        ]
        return f"{caps} minor units since {self.since:%Y-%m-%d} 00:00 UTC, {state}{''.join(notes)}"


@dataclass(frozen=True)
class DaySpend:
    spent: Mapping[str, int]
    guessed: int
    blind_currencies: tuple[str, ...]
    blind: int
    silent: int


def day_spend(
    hosts: Iterable[HostRecord],
    since: datetime,
    now: datetime,
    owned: Iterable[str] = (),
) -> DaySpend:
    """The spend per currency of the host spans inside ``[since, now)``, with the rules for
    owned, unpriced and silent hosts of the module docstring."""
    owned_set = set(owned)
    rows: list[tuple[HostRecord, float]] = []
    highest: dict[str, int] = {}
    for host in hosts:
        if host.provider in owned_set:
            continue
        seconds = overlap_seconds(host.created_at, host.released_at or now, since, now)
        if seconds <= 0:
            continue
        rows.append((host, seconds))
        if host.price_minor > 0:
            highest[host.currency] = max(highest.get(host.currency, 0), host.price_minor)
    spent: dict[str, int] = defaultdict(int)
    guessed = blind = silent = 0
    blind_currencies: set[str] = set()
    for host, seconds in rows:
        silent += host.registered_at is None
        price = host.price_minor
        if price <= 0:
            if host.currency not in highest:
                blind += 1
                blind_currencies.add(host.currency)
                continue
            guessed += 1
            price = highest[host.currency]
        spent[host.currency] += cost_minor(price, seconds)
    return DaySpend(dict(spent), guessed, tuple(sorted(blind_currencies)), blind, silent)


class Budget:
    """``caps`` maps a currency to the daily cap in minor units. No cap means no limit."""

    def __init__(
        self,
        meter: CostMeter,
        caps: Mapping[str, int],
        clock: Callable[[], datetime] = now_utc,
        *,
        owned: Iterable[str] = ("local-docker",),
    ) -> None:
        self.meter = meter
        self.caps = dict(caps)
        self.clock = clock
        self.owned = tuple(owned)

    async def check(self) -> BudgetState:
        now = self.clock()
        since = day_start(now)
        if not self.caps:
            return BudgetState(since, {}, self.caps)
        hosts = await self.meter.store.hosts(live=False)
        day = day_spend(hosts, since, now, self.owned)
        over = tuple(
            sorted(
                c
                for c, cap in self.caps.items()
                if day.spent.get(c, 0) >= cap or c in day.blind_currencies
            )
        )
        return BudgetState(since, day.spent, self.caps, over, day.guessed, day.blind, day.silent)

    async def guard(self) -> BudgetState:
        """Raise ``gpu.budget.over`` when the cap is reached."""
        state = await self.check()
        if state.stopped:
            raise LaunchwrightError(
                "gpu.budget.over",
                f"the daily GPU budget is reached: {state.line()}",
                context={"currencies": list(state.over)},
            )
        return state
