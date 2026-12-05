"""A circuit breaker per profile name. The rules are those of the TS ``CircuitBreaker``."""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Literal, Protocol

from launchwright.kernel import SystemClock
from launchwright.proxy.drivers.proxy.contract import FaultScope, ProbeResult, ProxyFault

type BreakerState = Literal["closed", "open", "half-open"]
#: pass: use the profile. probe: this caller holds the one half-open probe. blocked: skip it.
type Passage = Literal["pass", "probe", "blocked"]
type Outcome = Literal["ok", "SESSION", "PROVIDER", "TRANSIENT"]


def outcome_of(result: ProbeResult) -> Outcome:
    if result.ok:
        return "ok"
    scope: FaultScope = result.fault or "TRANSIENT"
    return scope


def _now_ms() -> float:
    return SystemClock().timestamp() * 1000


@dataclass(frozen=True)
class Trip:
    """One open period of a profile. ``opened_at`` is in ms since epoch."""

    opened_at: float


class BreakerStore(Protocol):
    """Where the breaker keeps its state. ``MemoryBreakerStore`` keeps it in this process.
    ``CacheBreakerStore`` keeps it in a cache, so every process on that cache shares it."""

    async def trip(self, profile: str) -> Trip | None: ...

    async def open(self, profile: str, opened_at: float) -> None: ...

    async def claim_probe(self, profile: str, trip: Trip, now: float, cooldown_ms: int) -> bool: ...

    async def free_probe(self, profile: str, trip: Trip) -> None: ...

    async def close(self, profile: str) -> None: ...


class MemoryBreakerStore:
    """Breaker state in a dict of this process."""

    def __init__(self) -> None:
        self._trips: dict[str, Trip] = {}
        self._probes: dict[str, float] = {}

    async def trip(self, profile: str) -> Trip | None:
        return self._trips.get(profile)

    async def open(self, profile: str, opened_at: float) -> None:
        self._trips[profile] = Trip(opened_at)
        self._probes.pop(profile, None)

    async def claim_probe(self, profile: str, trip: Trip, now: float, cooldown_ms: int) -> bool:
        if self._trips.get(profile) != trip:
            return False
        probe_at = self._probes.get(profile)
        if probe_at is not None and now < probe_at + cooldown_ms:
            return False
        self._probes[profile] = now
        return True

    async def free_probe(self, profile: str, trip: Trip) -> None:
        if self._trips.get(profile) == trip:
            self._probes.pop(profile, None)

    async def close(self, profile: str) -> None:
        self._trips.pop(profile, None)
        self._probes.pop(profile, None)


class BreakerCache(Protocol):
    """The part of a cache that ``CacheBreakerStore`` uses. ``CacheManager`` of
    ``launchwright-cache`` and each of its drivers fit it."""

    async def get(self, key: str, default: Any = None) -> Any: ...

    async def set(self, key: str, value: Any, ttl_ms: int | None = None) -> None: ...

    async def delete(self, key: str) -> None: ...

    async def incr(self, key: str, by: int = 1, ttl_ms: int | None = None) -> int | None: ...


class CacheBreakerStore:
    """Breaker state in a cache, shared by every process on that cache. The keys are those of the
    TS store: the trip is ``<prefix><profile>`` and the probe is the counter
    ``<prefix><profile>:probe:<openedAt>`` with a TTL of ``cooldown_ms``. The caller that counts
    1 holds the probe. A cache outage reads as a closed profile."""

    def __init__(self, cache: BreakerCache, prefix: str = "proxy:breaker:") -> None:
        self._cache = cache
        self._prefix = prefix

    async def trip(self, profile: str) -> Trip | None:
        value = await self._cache.get(self._key(profile))
        if isinstance(value, dict) and isinstance(value.get("openedAt"), int | float):
            return Trip(value["openedAt"])
        return None

    async def open(self, profile: str, opened_at: float) -> None:
        await self._cache.set(self._key(profile), {"openedAt": opened_at})

    async def claim_probe(self, profile: str, trip: Trip, now: float, cooldown_ms: int) -> bool:
        # A cache TTL is a positive integer; with no cooldown the probe is free at once.
        if cooldown_ms <= 0:
            return True
        return await self._cache.incr(self._probe_key(profile, trip), 1, cooldown_ms) == 1

    async def free_probe(self, profile: str, trip: Trip) -> None:
        await self._cache.delete(self._probe_key(profile, trip))

    async def close(self, profile: str) -> None:
        trip = await self.trip(profile)
        await self._cache.delete(self._key(profile))
        if trip is not None:
            await self._cache.delete(self._probe_key(profile, trip))

    def _key(self, profile: str) -> str:
        return f"{self._prefix}{profile}"

    def _probe_key(self, profile: str, trip: Trip) -> str:
        opened = trip.opened_at
        text = str(int(opened)) if float(opened).is_integer() else str(opened)
        return f"{self._prefix}{profile}:probe:{text}"


class DeferredBreakerStore:
    """A store that ``resolve`` gives at the first call; ``MemoryBreakerStore`` when it gives
    None. The dishka provider uses it to find the cache after the container is built."""

    def __init__(self, resolve: Callable[[], Awaitable[BreakerStore | None]]) -> None:
        self._resolve = resolve
        self._store: BreakerStore | None = None
        self._lock = asyncio.Lock()

    async def store(self) -> BreakerStore:
        """The store that holds the state."""
        async with self._lock:
            if self._store is None:
                self._store = await self._resolve() or MemoryBreakerStore()
            return self._store

    async def trip(self, profile: str) -> Trip | None:
        return await (await self.store()).trip(profile)

    async def open(self, profile: str, opened_at: float) -> None:
        await (await self.store()).open(profile, opened_at)

    async def claim_probe(self, profile: str, trip: Trip, now: float, cooldown_ms: int) -> bool:
        return await (await self.store()).claim_probe(profile, trip, now, cooldown_ms)

    async def free_probe(self, profile: str, trip: Trip) -> None:
        await (await self.store()).free_probe(profile, trip)

    async def close(self, profile: str) -> None:
        await (await self.store()).close(profile)


class CircuitBreaker:
    """A PROVIDER fault opens a profile for ``cooldown_ms``. Then it is half open: one caller
    gets ``probe``. An ``ok`` or SESSION outcome of the probe closes it, PROVIDER opens it again,
    TRANSIENT frees the probe. A probe that reports nothing for ``cooldown_ms`` is free again.
    The state lives in ``store``: this process by default, or a ``CacheBreakerStore``.
    """

    def __init__(
        self,
        cooldown_ms: int,
        now: Callable[[], float] | None = None,
        store: BreakerStore | None = None,
    ) -> None:
        self.cooldown_ms = cooldown_ms
        self._now = now or _now_ms
        self.store: BreakerStore = store if store is not None else MemoryBreakerStore()

    async def state(self, profile: str) -> BreakerState:
        trip = await self.store.trip(profile)
        if trip is None:
            return "closed"
        return "open" if self._now() < trip.opened_at + self.cooldown_ms else "half-open"

    async def open_until(self, profile: str) -> float | None:
        """The time in ms since epoch when an open profile becomes half open."""
        trip = await self.store.trip(profile)
        return None if trip is None else trip.opened_at + self.cooldown_ms

    async def open_error(self, profile: str) -> ProxyFault:
        """The ``proxy.provider.open`` fault of an open profile, with the end of its cooldown."""
        until = await self.open_until(profile)
        when = (
            datetime.fromtimestamp(until / 1000, UTC).isoformat()
            if until is not None
            else "a probe passes"
        )
        return ProxyFault(
            "proxy.provider.open",
            f'Proxy profile "{profile}" is open after a PROVIDER fault until {when}',
            "PROVIDER",
            context={"profile": profile, "until": until},
        )

    async def acquire(self, profile: str) -> Passage:
        trip = await self.store.trip(profile)
        if trip is None:
            return "pass"
        now = self._now()
        if now < trip.opened_at + self.cooldown_ms:
            return "blocked"
        claimed = await self.store.claim_probe(profile, trip, now, self.cooldown_ms)
        return "probe" if claimed else "blocked"

    async def report(self, profile: str, outcome: Outcome) -> None:
        if outcome == "PROVIDER":
            await self.store.open(profile, self._now())
            return
        trip = await self.store.trip(profile)
        if trip is None or self._now() < trip.opened_at + self.cooldown_ms:
            return
        if outcome in ("ok", "SESSION"):
            await self.store.close(profile)
        else:
            await self.store.free_probe(profile, trip)

    async def reset(self, profile: str) -> None:
        await self.store.close(profile)
