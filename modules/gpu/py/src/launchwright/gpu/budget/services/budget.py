"""The daily budget: the machine cost since 00:00 UTC per currency, against a cap.

The cap is the daily limit of the environment in ``Budget.limits``. When the spend of a currency
reaches it, the state is ``over``, and ``Fleet.rent`` raises ``gpu.budget.over``. The stop lifts by
itself at the next UTC day. Gaps in the price never hide spend:

- an unpriced host (a price of 0 at a provider that ``budget.owned`` does not name) bills at the
  highest price of the day in its currency, and with no such price its currency is over the cap;
- a silent host (one that never registered with the broker) bills from its rent time;
- a host of an owned provider costs nothing.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass, field, replace
from datetime import datetime

from launchwright.kernel import LaunchwrightError

from ...cost.services.cost import CostMeter, now_utc
from ...services.store import day_start
from .limits import LimitSet, Usage, measure
from .spend import day_spend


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
        if not self.caps:
            return "No daily limit"
        parts = [
            f"{currency} {self.spent.get(currency, 0)} of {cap}"
            for currency, cap in sorted(self.caps.items())
        ]
        state = "over the cap" if self.over else "under the cap"
        caps = ", ".join(parts)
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


class Budget:
    """The daily cap and the limits of one environment. ``caps`` maps a currency to the daily cap
    in minor units and is the daily limit of the environment in ``limits``. No cap: no limit.

    ``file`` is the environment limit that the project gives, here or through ``caps``. A fleet
    puts the resolved limits of its plan and of the live settings in ``limits`` at each pass."""

    def __init__(
        self,
        meter: CostMeter,
        caps: Mapping[str, int] | None = None,
        clock: Callable[[], datetime] = now_utc,
        *,
        owned: Iterable[str] = ("local-docker",),
        limits: LimitSet | None = None,
    ) -> None:
        self.meter = meter
        self.limits = limits or LimitSet()
        self.file = self.limits.environment
        if caps:
            self.caps = caps
        self.clock = clock
        self.owned = tuple(owned)

    @property
    def caps(self) -> Mapping[str, int]:
        return dict(self.limits.environment.daily or {})

    @caps.setter
    def caps(self, caps: Mapping[str, int]) -> None:
        daily = dict(caps) or None
        self.file = replace(self.file, daily=daily)
        environment = replace(self.limits.environment, daily=daily)
        self.limits = replace(self.limits, environment=environment)

    async def usage(self) -> Usage:
        """The spend since 00:00 UTC and the live GPUs, per level and name."""
        now = self.clock()
        store = self.meter.store
        hosts = await store.day_hosts(day_start(now))
        return measure(hosts, now, self.owned, environment=store.environment)

    async def check(self) -> BudgetState:
        now = self.clock()
        since = day_start(now)
        caps = self.caps
        if not caps:
            return BudgetState(since)
        hosts = await self.meter.store.day_hosts(since)
        day = day_spend(hosts, since, now, self.owned)
        over = tuple(
            sorted(
                c
                for c, cap in caps.items()
                if day.spent.get(c, 0) >= cap or c in day.blind_currencies
            )
        )
        return BudgetState(since, day.spent, caps, over, day.guessed, day.blind, day.silent)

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
