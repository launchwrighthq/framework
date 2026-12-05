"""``rate_limit``: the fixed window limiter of the TS ``rateLimit``, as a FastAPI dependency."""

import math
import re
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any, Protocol

from fastapi import Request, Response
from launchwright.http.services.errors import HttpError
from launchwright.kernel import LaunchwrightError

_UNITS = {
    "s": 1_000,
    "sec": 1_000,
    "second": 1_000,
    "m": 60_000,
    "min": 60_000,
    "minute": 60_000,
    "h": 3_600_000,
    "hour": 3_600_000,
    "d": 86_400_000,
    "day": 86_400_000,
}
_RATE = re.compile(r"^\s*([1-9][0-9]*)\s*/\s*([1-9][0-9]*)?\s*([a-z]+)\s*$")


@dataclass(frozen=True)
class Rate:
    limit: int
    window_ms: int


def parse_rate(spec: str) -> Rate:
    """Parse ``<count>/<unit>`` or ``<count>/<n><unit>``, for example ``60/min`` or ``100/15m``."""
    m = _RATE.match(spec)
    unit = _UNITS.get(m.group(3)) if m else None
    if m is None or unit is None:
        raise LaunchwrightError(
            "http.rate.invalid",
            f'"{spec}" is not a rate. Use <count>/<unit>, for example 60/min',
            context={"spec": spec},
        )
    return Rate(limit=int(m.group(1)), window_ms=int(m.group(2) or 1) * unit)


@dataclass
class RateHit:
    count: int
    """The number of hits in the window, this one included."""
    reset_at: int
    """The end of the window, in milliseconds since the epoch."""


class RateStore(Protocol):
    """The counters of ``rate_limit``: a fixed window per key. A store whose counts live in the
    memory of one process sets ``local = True``, and a deployed app refuses it for an inline
    rate."""

    async def hit(self, key: str, window_ms: int, now_ms: int) -> RateHit: ...


class MemoryRateStore:
    """A ``RateStore`` in process memory. It drops a window after its end."""

    local = True

    def __init__(self) -> None:
        self._windows: dict[str, RateHit] = {}
        self._last_sweep = 0

    async def hit(self, key: str, window_ms: int, now_ms: int) -> RateHit:
        start = (now_ms // window_ms) * window_ms
        wid = f"{key}@{start}"
        current = self._windows.get(wid) or RateHit(count=0, reset_at=start + window_ms)
        current.count += 1
        self._windows[wid] = current
        if now_ms - self._last_sweep >= 1_000:
            self._sweep(now_ms)
        return RateHit(current.count, current.reset_at)

    def __len__(self) -> int:
        return len(self._windows)

    def _sweep(self, now_ms: int) -> None:
        self._last_sweep = now_ms
        for wid in [w for w, hit in self._windows.items() if hit.reset_at <= now_ms]:
            del self._windows[wid]


@dataclass(frozen=True)
class InlineRate:
    """The inline rate of a ``rate_limit`` dependency, and its own store when it has one."""

    spec: str
    store: RateStore | None = None


_INLINE_RATE = "__lw_inline_rate__"


def inline_rate_of(call: Any) -> InlineRate | None:
    """The inline rate that ``rate_limit`` put on a dependency, or None."""
    rate = getattr(call, _INLINE_RATE, None)
    return rate if isinstance(rate, InlineRate) else None


async def _container_store(request: Request) -> RateStore:
    """The ``RateStore`` of the request scope that ``create_app`` opens.

    Raises ``kernel.unbound`` for an app that ``create_app`` did not wire.
    """
    container = getattr(request.state, "dishka_container", None)
    if container is None:
        raise LaunchwrightError(
            "kernel.unbound",
            "rate_limit needs the RateStore of the container; build the app with create_app",
        )
    store: RateStore = await container.get(RateStore)
    return store


def _default_key(request: Request) -> str:
    route = request.scope.get("route")
    path = getattr(route, "path_format", None) or request.url.path
    ip = getattr(request.state, "client_ip", None) or (
        request.client.host if request.client else None
    )
    return f"{request.method} {path}|{ip or 'unknown'}"


def _now_ms() -> int:
    return time.time_ns() // 1_000_000


def rate_limit(
    spec: str,
    *,
    key: Callable[[Request], str] | None = None,
    store: RateStore | None = None,
    now: Callable[[], int] | None = None,
) -> Callable[[Request, Response], Awaitable[None]]:
    """A FastAPI dependency: ``Depends(rate_limit("60/min"))``.

    Over the limit, it raises ``HttpError`` 429 with ``Retry-After``. Every response gets
    ``X-RateLimit-Limit``, ``X-RateLimit-Remaining`` and ``X-RateLimit-Reset`` (the end of the
    window in epoch seconds), as the ``ratelimit`` module sends them. The store is ``store``,
    else the ``RateStore`` of the request scope that ``create_app`` opens. The app of
    ``create_app`` adds the rate to its rate register when it starts.
    """
    rate = parse_rate(spec)
    key_of = key or _default_key
    clock = now or _now_ms

    async def dependency(request: Request, response: Response) -> None:
        chosen = store or await _container_store(request)
        t = clock()
        hit = await chosen.hit(f"rl:{spec}:{key_of(request)}", rate.window_ms, t)
        reset = max(0, math.ceil((hit.reset_at - t) / 1000))
        headers = {
            "x-ratelimit-limit": str(rate.limit),
            "x-ratelimit-remaining": str(max(0, rate.limit - hit.count)),
            "x-ratelimit-reset": str(math.ceil(hit.reset_at / 1000)),
        }
        if hit.count > rate.limit:
            raise HttpError(
                429,
                "http.rate.limited",
                "Too many requests",
                headers={**headers, "retry-after": str(max(1, reset))},
            )
        for name, value in headers.items():
            response.headers[name] = value

    setattr(dependency, _INLINE_RATE, InlineRate(spec, store))
    return dependency
