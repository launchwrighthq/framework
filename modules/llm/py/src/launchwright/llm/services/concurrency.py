"""The concurrency cap of a profile across processes, through ``cache.incr`` slot keys.

The same keys as TS: slot ``i`` of a profile is ``llm:inflight:<profile>:<i>``, so TS and Python
processes on one Redis share the cap.
"""

from __future__ import annotations

import logging
from collections.abc import Awaitable, Callable
from typing import Protocol

from launchwright.kernel import Clock, SystemClock


class SlotCache(Protocol):
    async def incr(self, key: str, by: int = 1, ttl_ms: int | None = None) -> int | None: ...

    async def delete(self, key: str) -> None: ...


class Slot:
    def __init__(self, release: Callable[[], Awaitable[None]] | None = None) -> None:
        self._release = release
        self._done = False

    async def release(self) -> None:
        if self._done or self._release is None:
            return
        self._done = True
        await self._release()


class ConcurrencyCap:
    """A semaphore of ``max`` slots per profile. A call owns a slot when its ``incr`` gives 1;
    ``release`` deletes the key; the TTL frees the slot of a crashed process. When the cache keeps
    no values (``incr`` gives None) the cap is not enforced, with one warning per profile."""

    def __init__(
        self,
        cache: SlotCache,
        *,
        wait_ms: int,
        poll_ms: int,
        log: logging.Logger | None = None,
        clock: Clock | None = None,
    ) -> None:
        self.cache = cache
        self.clock: Clock = clock or SystemClock()
        self.wait_ms = wait_ms
        self.poll_ms = poll_ms
        self.log = log or logging.getLogger("launchwright.llm")
        self._warned: set[str] = set()

    async def acquire(
        self, profile: str, max_slots: int, lease_ms: int, wait_ms: float | None = None
    ) -> Slot | None:
        """A slot of ``profile``, or None after the wait (the caller then fails over). The wait is
        the shorter of ``self.wait_ms`` and ``wait_ms``, the budget left of the call."""
        longest = self.wait_ms if wait_ms is None else min(self.wait_ms, wait_ms)
        until = self.clock.timestamp() + longest / 1000
        while True:
            for i in range(max_slots):
                key = f"llm:inflight:{profile}:{i}"
                n = await self.cache.incr(key, 1, lease_ms)
                if n is None:
                    if profile not in self._warned:
                        self._warned.add(profile)
                        self.log.warning(
                            "llm concurrency cap not enforced: the cache keeps no values",
                            extra={"profile": profile},
                        )
                    return Slot()
                if n == 1:

                    async def release(key: str = key) -> None:
                        await self.cache.delete(key)

                    return Slot(release)
            left = until - self.clock.timestamp()
            # Under 1 ms left ends the wait: a float clock lands a fraction short of ``until``.
            if left < 0.001:
                return None
            # The last poll sleeps only to the end of the wait: the wait never outlasts the budget.
            await self.clock.sleep(min(self.poll_ms / 1000, left))
