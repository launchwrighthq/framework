"""The limits of the environment, the groups, the card types and the suppliers, as pure functions.

``measure`` counts the spend of the UTC day and the live GPUs. ``refuse`` judges one new machine.
``reached``, ``stopped_groups`` and ``excess`` name what must stop, and ``warnings`` what is near.
A machine of an owned provider costs nothing and counts under no limit.
"""

from __future__ import annotations

from collections.abc import Iterable, Iterator, Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import datetime
from typing import Literal

from ...cost.services.cost import cost_minor
from ...services.store import HostRecord, day_start
from .spend import bills

Level = Literal["environment", "group", "card", "supplier"]
Mode = Literal["run", "hold", "stop"]
LimitKind = Literal["mode", "daily", "max_gpus", "share"]

DEFAULT_GROUP = "default"
OTHER_CARD = "other"
NO_TOTAL = "share without a total"
SHARES_CUT = "shares cut to the total"


@dataclass(frozen=True)
class Limit:
    """The limit of one level. ``daily`` maps a currency to minor units. None: no limit."""

    mode: Mode = "run"
    daily: Mapping[str, int] | None = None
    max_gpus: int | None = None


@dataclass(frozen=True)
class Share:
    """The part of the environment limit that only its group can use."""

    daily: Mapping[str, int] = field(default_factory=dict)
    gpus: int = 0


@dataclass(frozen=True)
class LimitSet:
    """Every limit of one environment. ``shares`` never add up to more than the total."""

    environment: Limit = field(default_factory=Limit)
    groups: Mapping[str, Limit] = field(default_factory=dict)
    cards: Mapping[str, Limit] = field(default_factory=dict)
    suppliers: Mapping[str, Limit] = field(default_factory=dict)
    shares: Mapping[str, Share] = field(default_factory=dict)
    #: The seconds that a busy machine of a group gets at a limit. A missing group gets
    #: ``default_grace``.
    grace_seconds: Mapping[str, float] = field(default_factory=dict)
    queued: Mapping[str, Literal["wait", "fail"]] = field(default_factory=dict)
    warn_percent: int = 80
    default_grace: float = 600.0


@dataclass(frozen=True)
class LimitRefusal:
    """Why a machine cannot start. ``holders``: the groups whose unused shares hold the rest."""

    level: Level | Literal["share", "pool"]
    name: str
    kind: LimitKind
    text: str
    holders: tuple[str, ...] = ()
    #: The mode that refuses, for the kind mode.
    mode: Mode | None = None


@dataclass(frozen=True)
class Candidate:
    """One machine that the fleet wants to rent. ``price_minor`` is per hour for the machine."""

    group: str
    card: str
    supplier: str
    gpus: int
    price_minor: int
    currency: str
    owned: bool = False


@dataclass(frozen=True)
class Reached:
    """A limit that is reached or near. ``currency`` is None for the kind ``mode``."""

    level: Level
    name: str
    kind: Literal["mode", "daily"]
    currency: str | None = None
    spent: int = 0
    limit: int = 0


@dataclass(frozen=True)
class Use:
    """The use at one level. ``blind`` names the currencies with a machine of unknown price.
    ``reserved`` is the rest of the first hour of each live machine. Only a rent counts it."""

    spent: Mapping[str, int] = field(default_factory=dict)
    gpus: int = 0
    blind: frozenset[str] = frozenset()
    reserved: Mapping[str, int] = field(default_factory=dict)

    def committed(self) -> Use:
        """The use with the reserved money as spent."""
        names = {*self.spent, *self.reserved}
        spent = {c: self.spent.get(c, 0) + self.reserved.get(c, 0) for c in names}
        return Use(spent, self.gpus, self.blind)


@dataclass(frozen=True)
class Usage:
    """The use of one environment since 00:00 UTC. ``highest`` is the highest price per currency,
    which an unpriced machine is billed at."""

    environment: Use = field(default_factory=Use)
    groups: Mapping[str, Use] = field(default_factory=dict)
    cards: Mapping[str, Use] = field(default_factory=dict)
    suppliers: Mapping[str, Use] = field(default_factory=dict)
    name: str = ""
    highest: Mapping[str, int] = field(default_factory=dict)
    owned: frozenset[str] = frozenset()


def group_of(host: HostRecord) -> str:
    return host.group or DEFAULT_GROUP


def card_name(host: HostRecord) -> str:
    return host.card or OTHER_CARD


def gpus_of(host: HostRecord) -> int:
    return 1 if host.gpus is None else host.gpus


class _Tally:
    """Adds up the use of one level."""

    def __init__(self) -> None:
        self.spent: dict[str, int] = {}
        self.gpus = 0
        self.blind: set[str] = set()
        self.reserved: dict[str, int] = {}

    def use(self) -> Use:
        return Use(self.spent, self.gpus, frozenset(self.blind), self.reserved)


def _first_hour_left(host: HostRecord, now: datetime, highest: Mapping[str, int]) -> int:
    """The part of the first hour of a live host that is not billed yet."""
    price = host.price_minor if host.price_minor > 0 else highest.get(host.currency, 0)
    return max(0, price - cost_minor(price, (now - host.created_at).total_seconds()))


def measure(
    hosts: Iterable[HostRecord],
    now: datetime,
    owned: Iterable[str] = (),
    *,
    environment: str | None = None,
) -> Usage:
    """The spend since 00:00 UTC and the live GPUs of ``hosts``, per level and name."""
    owned_set = frozenset(owned)
    counted = [h for h in hosts if h.provider not in owned_set]
    tallies: dict[tuple[Level, str], _Tally] = {}

    def levels(host: HostRecord) -> list[_Tally]:
        keys: tuple[tuple[Level, str], ...] = (
            ("environment", ""),
            ("group", group_of(host)),
            ("card", card_name(host)),
            ("supplier", host.provider),
        )
        return [tallies.setdefault(key, _Tally()) for key in keys]

    billed, highest = bills(counted, day_start(now), now)
    for host in counted:
        if host.live:
            left = _first_hour_left(host, now, highest)
            for tally in levels(host):
                tally.gpus += gpus_of(host)
                tally.reserved[host.currency] = tally.reserved.get(host.currency, 0) + left
    for bill in billed:
        currency = bill.host.currency
        for tally in levels(bill.host):
            if bill.amount_minor is None:
                tally.blind.add(currency)
            else:
                tally.spent[currency] = tally.spent.get(currency, 0) + bill.amount_minor

    def named(level: Level) -> dict[str, Use]:
        return {name: t.use() for (at, name), t in sorted(tallies.items()) if at == level}

    return Usage(
        environment=named("environment").get("", Use()),
        groups=named("group"),
        cards=named("card"),
        suppliers=named("supplier"),
        name=environment or "",
        highest=highest,
        owned=owned_set,
    )


@dataclass(frozen=True)
class _Row:
    level: Level
    name: str
    limit: Limit
    use: Use

    @property
    def text(self) -> str:
        return f"{self.level} {self.name}".rstrip()


def _rows(limits: LimitSet, usage: Usage) -> Iterator[_Row]:
    """Each level that has a limit, from the environment to the suppliers."""
    yield _Row("environment", usage.name, limits.environment, usage.environment)
    named: tuple[tuple[Level, Mapping[str, Limit], Mapping[str, Use]], ...] = (
        ("group", limits.groups, usage.groups),
        ("card", limits.cards, usage.cards),
        ("supplier", limits.suppliers, usage.suppliers),
    )
    for level, by_name, uses in named:
        for name, limit in sorted(by_name.items()):
            yield _Row(level, name, limit, uses.get(name, Use()))


def _daily_reached(row: _Row) -> list[Reached]:
    return [
        Reached(row.level, row.name, "daily", currency, row.use.spent.get(currency, 0), limit)
        for currency, limit in sorted((row.limit.daily or {}).items())
        if row.use.spent.get(currency, 0) >= limit or currency in row.use.blind
    ]


def _refuse_mode(rows: Sequence[_Row]) -> LimitRefusal | None:
    modes: tuple[Mode, ...] = ("stop", "hold")
    for mode in modes:
        for row in rows:
            if row.limit.mode == mode:
                text = f"{row.text} is on {mode}"
                return LimitRefusal(row.level, row.name, "mode", text, mode=mode)
    return None


def _refuse_daily(row: _Row, price: int, currency: str) -> LimitRefusal | None:
    hits = _daily_reached(row)
    if hits:
        hit = hits[0]
        text = f"{row.text} at {hit.spent} of {hit.limit} {hit.currency} minor units"
        if hit.currency in row.use.blind:
            text += ", with a machine of unknown price"
        return LimitRefusal(row.level, row.name, "daily", text)
    cap = (row.limit.daily or {}).get(currency)
    spent = row.use.spent.get(currency, 0)
    held = row.use.reserved.get(currency, 0)
    if cap is None or spent + held + price <= cap:
        return None
    unit = f"{currency} minor units"
    text = f"{row.text} at {spent} of {cap} {unit}, "
    text += f"{held} {unit} reserved for first hours, " if held else ""
    text += f"no room for {price} {unit}"
    return LimitRefusal(row.level, row.name, "daily", text)


def _refuse_gpus(row: _Row, gpus: int) -> LimitRefusal | None:
    most = row.limit.max_gpus
    if most is None or row.use.gpus + gpus <= most:
        return None
    text = f"{row.text} at {row.use.gpus} of {most} GPUs"
    return LimitRefusal(row.level, row.name, "max_gpus", text)


def kept(limits: LimitSet, usage: Usage) -> Mapping[str, Share]:
    """The unused part of each share. A share of a kind with no environment limit keeps nothing."""
    total = limits.environment
    unused: dict[str, Share] = {}
    for name, share in limits.shares.items():
        use = usage.groups.get(name, Use())
        daily = {
            currency: max(0, amount - use.spent.get(currency, 0))
            for currency, amount in share.daily.items()
            if currency in (total.daily or {})
        }
        gpus = 0 if total.max_gpus is None else max(0, share.gpus - use.gpus)
        unused[name] = Share(daily, gpus)
    return unused


def _kept_money(unused: Mapping[str, Share], group: str, currency: str) -> dict[str, int]:
    """The money that the shares of the other groups hold, per group."""
    held = {name: share.daily.get(currency, 0) for name, share in unused.items() if name != group}
    return {name: amount for name, amount in sorted(held.items()) if amount > 0}


def _money_share_refusal(
    group: str, currency: str, limits: LimitSet, usage: Usage, unused: Mapping[str, Share]
) -> LimitRefusal | None:
    """The refusal of a group whose part of the total is used up, before any new machine."""
    total = (limits.environment.daily or {}).get(currency)
    held = _kept_money(unused, group, currency)
    if total is None or not held:
        return None
    free = total - usage.environment.spent.get(currency, 0) - sum(held.values())
    return _share_refusal(group, 0, f"{currency} minor units", held) if free <= 0 else None


def _share_refusal(group: str, free: int, unit: str, held: Mapping[str, int]) -> LimitRefusal:
    names = ", ".join(f"{name} ({amount} {unit})" for name, amount in held.items())
    text = f"group {group} has {free} {unit} left, the rest is kept for {names}"
    return LimitRefusal("share", group, "share", text, tuple(held))


def _refuse_share(
    limits: LimitSet, usage: Usage, candidate: Candidate, price: int
) -> LimitRefusal | None:
    unused = kept(limits, usage)
    group, currency = candidate.group, candidate.currency
    for each in sorted(limits.environment.daily or {}):
        refusal = _money_share_refusal(group, each, limits, usage, unused)
        if refusal is not None:
            return refusal
    cap = (limits.environment.daily or {}).get(currency)
    # A first hour that a group reserved uses its own share, so the share holds that much less.
    groups = {name: use.committed() for name, use in usage.groups.items()}
    money = _kept_money(kept(limits, replace(usage, groups=groups)), group, currency)
    if cap is not None and money:
        spent = usage.environment.committed().spent.get(currency, 0)
        free = max(0, cap - spent - sum(money.values()))
        if price > free:
            return _share_refusal(group, free, f"{currency} minor units", money)
    most = limits.environment.max_gpus
    held = {n: s.gpus for n, s in sorted(unused.items()) if n != group and s.gpus > 0}
    if most is None or not held:
        return None
    left = most - usage.environment.gpus - sum(held.values())
    return _share_refusal(group, max(0, left), "GPUs", held) if candidate.gpus > left else None


def refuse(limits: LimitSet, usage: Usage, candidate: Candidate) -> LimitRefusal | None:
    """The first limit that does not allow ``candidate``, or None when each one allows it.

    The order is the mode, the money for the first hour, the GPUs, then the shares. A candidate
    with no price counts at the highest known price of its currency."""
    if candidate.owned:
        return None
    price = candidate.price_minor
    if price <= 0:
        price = usage.highest.get(candidate.currency, 0)
    own = {
        "environment": usage.name,
        "group": candidate.group,
        "card": candidate.card,
        "supplier": candidate.supplier,
    }
    rows = [row for row in _rows(limits, usage) if row.name == own[row.level]]
    found = _refuse_mode(rows)
    if found is not None:
        return found
    for row in rows:
        found = _refuse_daily(row, price, candidate.currency)
        if found is not None:
            return found
    for row in rows:
        found = _refuse_gpus(row, candidate.gpus)
        if found is not None:
            return found
    return _refuse_share(limits, usage, candidate, price)


def reached(limits: LimitSet, usage: Usage) -> list[Reached]:
    """The limits whose machines must stop: the mode ``stop``, or a daily limit that is used up."""
    found: list[Reached] = []
    for row in _rows(limits, usage):
        if row.limit.mode == "stop":
            found.append(Reached(row.level, row.name, "mode"))
        found.extend(_daily_reached(row))
    return found


def stopped_groups(limits: LimitSet, usage: Usage) -> Mapping[str, LimitRefusal]:
    """The groups that used up the money that the shares of the other groups leave to them."""
    unused = kept(limits, usage)
    names = {DEFAULT_GROUP, *limits.groups, *limits.shares, *usage.groups}
    found: dict[str, LimitRefusal] = {}
    for name in sorted(names):
        for currency in sorted(limits.environment.daily or {}):
            refusal = _money_share_refusal(name, currency, limits, usage, unused)
            if refusal is not None:
                found.setdefault(name, refusal)
    return found


def warnings(limits: LimitSet, usage: Usage) -> list[Reached]:
    """The daily limits at ``warn_percent`` or more. A reached limit is one of them."""
    found: list[Reached] = []
    for row in _rows(limits, usage):
        for currency, limit in sorted((row.limit.daily or {}).items()):
            spent = row.use.spent.get(currency, 0)
            if spent * 100 >= limit * limits.warn_percent or currency in row.use.blind:
                found.append(Reached(row.level, row.name, "daily", currency, spent, limit))
    return found


def _first_to_go(hosts: Iterable[HostRecord]) -> list[HostRecord]:
    """A machine that already leaves, then a free one, then the newest. So a later pass picks the
    same machines again, and a busy machine goes only when no free one is left."""

    def key(host: HostRecord) -> tuple[bool, bool, datetime, str]:
        leaves = host.stop_at is not None or host.drain or host.state == "draining"
        return (leaves, not host.at_work, host.created_at, host.id)

    return sorted(hosts, key=key, reverse=True)


def _over_share(limits: LimitSet, live: Sequence[HostRecord], most: int) -> list[HostRecord]:
    """The machines that can go for the environment limit: those of the groups above their share."""
    used: dict[str, int] = {}
    for host in live:
        used[group_of(host)] = used.get(group_of(host), 0) + gpus_of(host)
    shares = {name: share.gpus for name, share in limits.shares.items()}
    held = sum(max(0, share - used.get(name, 0)) for name, share in shares.items())
    if sum(used.values()) + held <= most:
        return []
    above = [h for h in live if used[group_of(h)] > shares.get(group_of(h), 0)]
    return above or (list(live) if sum(used.values()) > most else [])


def excess(limits: LimitSet, usage: Usage, hosts: Iterable[HostRecord]) -> list[HostRecord]:
    """The machines that must go because a GPU limit, or a share in GPUs, is below the use."""
    live = _first_to_go(h for h in hosts if h.live and h.provider not in usage.owned)
    gone: list[HostRecord] = []

    def drop(host: HostRecord) -> None:
        live.remove(host)
        gone.append(host)

    for row in _rows(limits, usage):
        if row.level == "environment" or row.limit.max_gpus is None:
            continue
        own = [h for h in live if _name_at(row.level, h) == row.name]
        while own and sum(gpus_of(h) for h in own) > row.limit.max_gpus:
            drop(own.pop(0))
    most = limits.environment.max_gpus
    while most is not None:
        above = _over_share(limits, live, most)
        if not above:
            break
        drop(above[0])
    return gone


def _name_at(level: Level, host: HostRecord) -> str:
    if level == "group":
        return group_of(host)
    return card_name(host) if level == "card" else host.provider


def fit_shares(
    environment: Limit, shares: Mapping[str, Share]
) -> tuple[Mapping[str, Share], tuple[str, ...]]:
    """The shares, cut in the same proportion when they add up to more than the total, and the
    notes for the state."""
    daily = environment.daily or {}
    currencies = sorted({c for share in shares.values() for c, v in share.daily.items() if v > 0})
    fitted = dict(shares)
    notes: list[str] = []
    for currency in currencies:
        if currency not in daily:
            notes.append(NO_TOTAL)
            continue
        total = sum(share.daily.get(currency, 0) for share in shares.values())
        if total > daily[currency]:
            notes.append(SHARES_CUT)
            for name, share in fitted.items():
                if currency in share.daily:
                    part = share.daily[currency] * daily[currency] // total
                    fitted[name] = replace(share, daily={**share.daily, currency: part})
    gpus = sum(share.gpus for share in shares.values())
    if gpus > 0 and environment.max_gpus is None:
        notes.append(NO_TOTAL)
    elif environment.max_gpus is not None and gpus > environment.max_gpus:
        notes.append(SHARES_CUT)
        for name, share in fitted.items():
            fitted[name] = replace(share, gpus=share.gpus * environment.max_gpus // gpus)
    return fitted, tuple(dict.fromkeys(notes))
