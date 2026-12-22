"""Cost: machine minutes times the hourly price of each host, call rows, monthly summary.

- A host costs its rented hourly price for each second from ``created_at`` to ``released_at``
  (or now). ``span_cost`` gives the cost of the part of that span inside a window.
- ``record_machine`` writes one ``machine`` ledger row when a host is released.
- ``record_call`` writes one ``call`` row per finished call: the machine time of the call at
  the price of its host. A call row attributes cost; it adds no spend to the machine rows.
- ``monthly_summary`` gives one ``CostLine`` per provider, shape and currency, with the basis
  ``metered``, for the cost report of the ``ops`` module.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime

from launchwright.kernel import SystemClock
from launchwright.queue import uuid7

from ...services.store import FleetStore, HostRecord, LedgerRow

_SYSTEM_CLOCK = SystemClock()


def now_utc() -> datetime:
    """The time of the system clock: the default ``clock`` of the gpu services."""
    return _SYSTEM_CLOCK.now()


def cost_minor(price_minor_per_hour: int, seconds: float) -> int:
    """The cost of ``seconds`` at an hourly price, rounded half up to a whole minor unit."""
    if seconds <= 0:
        return 0
    return int(price_minor_per_hour * seconds / 3600 + 0.5)


def overlap_seconds(start: datetime, end: datetime, since: datetime, until: datetime) -> float:
    """The seconds of ``[start, end)`` inside ``[since, until)``."""
    return max(0.0, (min(end, until) - max(start, since)).total_seconds())


def host_end(host: HostRecord, now: datetime) -> datetime:
    return host.released_at or now


def span_cost(
    host: HostRecord, since: datetime, until: datetime, now: datetime
) -> tuple[float, int]:
    """The seconds and the cost of a host inside ``[since, until)``."""
    seconds = overlap_seconds(host.created_at, host_end(host, now), since, until)
    return seconds, cost_minor(host.price_minor, seconds)


@dataclass(frozen=True)
class CostLine:
    """One line of a cost report. The ``ops`` cost report reads these.

    ``basis`` is ``metered``: the module counted the machine seconds and priced them at the
    rented hourly price. A provider invoice may differ by its rounding.
    """

    source: str
    item: str
    period: str
    quantity: float
    unit: str
    amount_minor: int
    currency: str
    basis: str = "metered"


class CostMeter:
    """Writes ledger rows and reads cost from the fleet store."""

    def __init__(self, store: FleetStore, clock: Callable[[], datetime] = now_utc) -> None:
        self.store = store
        self.clock = clock

    async def record_machine(self, host: HostRecord) -> LedgerRow:
        """One ``machine`` row for the whole span of a released host."""
        now = self.clock()
        end = host_end(host, now)
        seconds = max(0.0, (end - host.created_at).total_seconds())
        row = LedgerRow(
            id=uuid7(),
            at=end,
            kind="machine",
            host_id=host.id,
            provider=host.provider,
            shape=host.shape,
            pool=host.pool,
            group=host.group,
            card=host.card,
            seconds=seconds,
            amount_minor=cost_minor(host.price_minor, seconds),
            currency=host.currency,
        )
        await self.store.add_ledger(row)
        return row

    async def record_call(
        self, host: HostRecord, service: str, ref: str, seconds: float
    ) -> LedgerRow:
        """One ``call`` row: ``seconds`` of the host for one call of ``service``."""
        row = LedgerRow(
            id=uuid7(),
            at=self.clock(),
            kind="call",
            host_id=host.id,
            provider=host.provider,
            shape=host.shape,
            pool=host.pool,
            group=host.group,
            card=host.card,
            seconds=max(0.0, seconds),
            amount_minor=cost_minor(host.price_minor, seconds),
            currency=host.currency,
            service=service,
            ref=ref,
        )
        await self.store.add_ledger(row)
        return row

    async def spend(self, since: datetime, until: datetime) -> dict[str, int]:
        """The machine cost per currency of every host span inside ``[since, until)``."""
        now = self.clock()
        totals: dict[str, int] = defaultdict(int)
        for host in await self.store.hosts(live=False):
            totals[host.currency] += span_cost(host, since, until, now)[1]
        return dict(totals)

    async def monthly_summary(self, year: int, month: int) -> list[CostLine]:
        """One line per provider, shape and currency for the month, in machine minutes."""
        since = datetime(year, month, 1, tzinfo=UTC)
        until = datetime(year + (month == 12), month % 12 + 1, 1, tzinfo=UTC)
        now = self.clock()
        minutes: dict[tuple[str, str, str], float] = defaultdict(float)
        amounts: dict[tuple[str, str, str], int] = defaultdict(int)
        for host in await self.store.hosts(live=False):
            seconds, amount = span_cost(host, since, until, now)
            if seconds <= 0:
                continue
            key = (host.provider, host.shape, host.currency)
            minutes[key] += seconds / 60
            amounts[key] += amount
        period = f"{year:04d}-{month:02d}"
        return [
            CostLine(
                source="gpu",
                item=f"{provider}/{shape}",
                period=period,
                quantity=round(minutes[(provider, shape, currency)], 2),
                unit="machine-minute",
                amount_minor=amounts[(provider, shape, currency)],
                currency=currency,
            )
            for provider, shape, currency in sorted(minutes)
        ]

    async def calls_by_service(self, since: datetime, until: datetime) -> dict[str, int]:
        """The attributed cost of the calls of each service, from the ``call`` rows."""
        totals: dict[str, int] = defaultdict(int)
        for row in await self.store.ledger(since, until, "call"):
            totals[f"{row.service}:{row.currency}"] += row.amount_minor
        return dict(totals)
