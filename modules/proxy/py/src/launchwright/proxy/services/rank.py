"""The pure ranking steps: country first, profile order, closest address, least
loaded. The rules are those of the TS ``rankCandidates``."""

from __future__ import annotations

import ipaddress
import math
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass
from datetime import datetime

from launchwright.proxy.services.geo import NearestResult, nearest_country


@dataclass(frozen=True)
class Candidate:
    """One exit that a new assignment may take, or one session that a gateway profile may mint.

    ``exit_id`` is None for a minted session; ``serves`` then holds the served countries, or None
    for every country. ``load`` is the live assignments of the task on the exit."""

    exit_id: str | None
    profile: str
    country: str | None
    exit_ip: str | None
    load: int
    last_seen_at: datetime | None
    serves: tuple[str, ...] | None = None


@dataclass(frozen=True)
class Ranking:
    #: The target country, the nearest served country, or None when every country is a target.
    country: str | None
    #: The candidates of one country and one profile, best first.
    ranked: list[Candidate]
    #: Country codes that the centroid table does not hold.
    unknown: tuple[str, ...]


def _in_country(c: Candidate, country: str) -> bool:
    if c.exit_id is None:
        return c.serves is None or country in c.serves
    return c.country == country


def _served(candidates: Iterable[Candidate]) -> list[str]:
    out: set[str] = set()
    for c in candidates:
        if c.exit_id is None:
            out.update(c.serves or ())
        elif c.country is not None:
            out.add(c.country)
    return sorted(out)


def closeness(previous: str | None, ip: str | None) -> int:
    """0 for the same /24 (IPv6 /64), 1 for the same /16 (IPv6 /48), 2 for the rest and for an
    unknown address."""
    if not previous or not ip:
        return 2
    try:
        a = ipaddress.ip_address(previous)
        b = ipaddress.ip_address(ip)
    except ValueError:
        return 2
    if a.version != b.version:
        return 2
    near, far = (8, 16) if a.version == 4 else (64, 80)
    if int(a) >> near == int(b) >> near:
        return 0
    return 1 if int(a) >> far == int(b) >> far else 2


def _order(previous: str | None) -> Callable[[Candidate], tuple[int, int, float, bool, str]]:
    def key(c: Candidate) -> tuple[int, int, float, bool, str]:
        seen = c.last_seen_at.timestamp() if c.last_seen_at is not None else -math.inf
        return (
            closeness(previous, c.exit_ip),
            c.load,
            seen,
            c.exit_id is not None,
            c.exit_id or "",
        )

    return key


def rank_candidates(
    candidates: Sequence[Candidate],
    chain: Sequence[str],
    *,
    target: str | None,
    strict_country: bool,
    previous_ip: str | None = None,
    nearest: Callable[[str, Iterable[str]], NearestResult] = nearest_country,
) -> Ranking:
    """The ranking steps. The first candidate of ``ranked`` wins."""
    pool = [c for c in candidates if c.profile in chain]
    country = target
    unknown: tuple[str, ...] = ()
    if target is not None:
        exact = [c for c in pool if _in_country(c, target)]
        if exact:
            pool = exact
        elif strict_country:
            pool = []
        else:
            near = nearest(target, _served(pool))
            unknown = near.unknown
            country = near.country
            chosen = near.country
            pool = [] if chosen is None else [c for c in pool if _in_country(c, chosen)]
    profile = next((p for p in chain if any(c.profile == p for c in pool)), None)
    ranked = sorted((c for c in pool if c.profile == profile), key=_order(previous_ip))
    return Ranking(country, ranked, unknown)
