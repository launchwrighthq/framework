"""The watchdog on both sides of the broker.

Host side: the agent touches a beat file after
each beat that the broker answered. ``HostWatchdog.check`` destroys the machine through the
provider's ``destroy`` of its own id when the broker is silent so long that the next check
would come after the deadline. So a host ends within ``deadline_seconds`` of its last answered
beat. A failed destroy is tried again at each check.

Control side: ``reap_silent`` releases every live host whose last beat (or, before the first
beat, its rent time plus the boot grace) is older than the deadline. ``reap_slow`` releases every
live host that has no ready time at its ready deadline. The release destroys the machine through
the provider of the host.
"""

from __future__ import annotations

import asyncio
import logging
import time
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timedelta
from pathlib import Path
from typing import TYPE_CHECKING, Protocol

from launchwright.kernel import LaunchwrightError

from ...fleet.drivers.gpu_provider.contract import GpuProvider
from ...placement.services.suppress import NO_BEAT, SLOW_START
from ...services.store import HostRecord, reports_ready

if TYPE_CHECKING:
    from ...fleet.services.fleet import Fleet

log = logging.getLogger("launchwright.gpu.watchdog")


class BeatSource(Protocol):
    def last_beat(self) -> float | None:
        """The Unix time of the last beat that the broker answered, or None."""
        ...


class BeatFile:
    """The beat as the mtime of a file, so the watchdog can run in its own process."""

    def __init__(self, path: str | Path) -> None:
        self.path = Path(path)

    def touch(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.touch()

    def last_beat(self) -> float | None:
        try:
            return self.path.stat().st_mtime
        except FileNotFoundError:
            return None


@dataclass(frozen=True)
class Verdict:
    destroy: bool
    silent_seconds: float
    reason: str
    error: str | None = None


class HostWatchdog:
    """Ends this machine when the broker is silent past the deadline."""

    def __init__(
        self,
        provider: GpuProvider,
        machine_id: str,
        beat: BeatSource,
        *,
        deadline_seconds: float,
        check_seconds: float = 60.0,
        started: float | None = None,
        clock: Callable[[], float] = time.time,
    ) -> None:
        if check_seconds >= deadline_seconds:
            raise LaunchwrightError(
                "gpu.watchdog.timing",
                "the check interval must be shorter than the deadline",
                context={"deadline": deadline_seconds, "check": check_seconds},
            )
        self.provider = provider
        self.machine_id = machine_id
        self.beat = beat
        self.deadline = deadline_seconds
        self.check_seconds = check_seconds
        self.clock = clock
        self.started = started if started is not None else clock()
        self.destroyed = False

    def check(self) -> Verdict:
        now = self.clock()
        last = self.beat.last_beat()
        silent = now - (self.started if last is None else max(last, self.started))
        if silent + self.check_seconds <= self.deadline:
            return Verdict(False, silent, "the broker answered in time")
        try:
            self.provider.destroy(self.machine_id)
        except LaunchwrightError as error:
            log.error(
                "watchdog self destroy failed",
                extra={"provider": self.provider.name, "code": error.code},
            )
            return Verdict(True, silent, "self destroy failed; tries again", error.code)
        self.destroyed = True
        log.error(
            "watchdog destroyed this host", extra={"provider": self.provider.name, "silent": silent}
        )
        return Verdict(True, silent, "the broker is silent past the deadline")

    async def run(self, stop: asyncio.Event) -> Verdict | None:
        """Check every ``check_seconds`` until ``stop`` or a destroy."""
        while not stop.is_set():
            verdict = await asyncio.to_thread(self.check)
            if self.destroyed:
                return verdict
            try:
                await asyncio.wait_for(stop.wait(), timeout=self.check_seconds)
            except TimeoutError:
                continue
        return None


def silent_for(host: HostRecord, now: datetime, boot_grace_seconds: float) -> float:
    """The seconds since the last beat, or since the rent time plus the boot grace."""
    since = host.last_beat_at or (host.created_at + timedelta(seconds=boot_grace_seconds))
    return (now - since).total_seconds()


async def reap_silent(
    fleet: Fleet,
    *,
    deadline_seconds: float,
    boot_grace_seconds: float,
    now: datetime | None = None,
) -> list[HostRecord]:
    """Release every own live host that is silent for ``deadline_seconds`` or more."""
    at = now or fleet.clock()
    reaped: list[HostRecord] = []
    for host in await fleet.planned_hosts():
        if silent_for(host, at, boot_grace_seconds) >= deadline_seconds:
            reaped.append(await fleet.release(host.id, NO_BEAT))
    return reaped


def slow_start(host: HostRecord, now: datetime, deadline_seconds: float) -> bool:
    """True when ``host`` has no ready time ``deadline_seconds`` after its rent. A deadline of 0
    is off. A registered host with no services report never reports a ready time, so it is
    never slow. A host that did work, or whose stored report is ready, served before the broker
    stamped ready times, so it is not slow either."""
    if deadline_seconds <= 0 or host.ready_at is not None:
        return False
    if host.registered_at is not None and (host.service_states is None or host.last_work_at):
        return False
    stored = [(str(s.get("name")), str(s.get("state"))) for s in host.service_states or ()]
    if reports_ready(host.services, stored):
        return False
    return (now - host.created_at).total_seconds() >= deadline_seconds


async def reap_slow(
    fleet: Fleet, *, deadline_seconds: float, now: datetime | None = None
) -> list[HostRecord]:
    """Release every live host that is not ready at its ready deadline: the value of its pool
    in the plan, else ``deadline_seconds``."""
    at = now or fleet.clock()
    reaped: list[HostRecord] = []
    for listed in await fleet.planned_hosts():
        pool = fleet.plan.pools.get(listed.pool)
        own = None if pool is None else pool.ready_deadline_seconds
        deadline = deadline_seconds if own is None else own
        if not slow_start(listed, at, deadline):
            continue
        # A beat can make the host ready after the list read: judge the row of this moment.
        host = await fleet.store.get_host(listed.id)
        if host is not None and host.live and slow_start(host, at, deadline):
            reaped.append(await fleet.release(host.id, SLOW_START))
    return reaped
