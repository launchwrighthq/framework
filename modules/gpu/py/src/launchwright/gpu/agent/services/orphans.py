"""End the replicas that an earlier run of the host agent left behind.

An agent that dies (SIGKILL, OOM kill, crash) leaves its replicas and their engine children
alive, and they keep their GPU memory. Each replica gets ``LW_GPU_AGENT`` (the state folder of
its agent) and ``LW_GPU_AGENT_RUN`` (an id new at each agent start) in its env. Before its first
spawn, the agent ends each process of its user that holds its own ``LW_GPU_AGENT`` and another
run id: SIGTERM to the process group, then SIGKILL to what is left after the grace.
"""

from __future__ import annotations

import logging
import os
import signal
import uuid
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Protocol

from launchwright.kernel import Clock, LaunchwrightError, SystemClock

from .process import SERVICE_ENV, SERVICES_ENV

log = logging.getLogger("launchwright.gpu.agent")

AGENT_ENV = "LW_GPU_AGENT"
RUN_ENV = "LW_GPU_AGENT_RUN"
GRACE_SECONDS = 10.0
#: Seconds between two reads of the process table while the reaper waits.
POLL_SECONDS = 0.2
#: The longest wait for a process to vanish after SIGKILL.
KILL_WAIT_SECONDS = 5.0

#: ``("group", pgid)``, or ``("pid", pid)`` for a process that the reaper signals alone.
Target = tuple[str, int]


@dataclass(frozen=True)
class HostProcess:
    pid: int
    group: int
    env: Mapping[str, str] = field(default_factory=dict)


@dataclass(frozen=True)
class Reaped:
    """One process group that the reaper ended. ``group`` is None for a process signalled alone."""

    pid: int
    group: int | None
    services: str | None
    forced: bool


class ProcessTable(Protocol):
    own_pid: int
    own_group: int

    def processes(self) -> list[HostProcess]:
        """The live processes of this user. A zombie is not live."""
        ...

    def signal_group(self, group: int, sig: signal.Signals) -> None: ...

    def signal_process(self, pid: int, sig: signal.Signals) -> None: ...


def _environ(raw: bytes) -> dict[str, str]:
    pairs = (item.split(b"=", 1) for item in raw.split(b"\0") if b"=" in item)
    return {k.decode(errors="replace"): v.decode(errors="replace") for k, v in pairs}


class LinuxProcessTable:
    """The processes of ``/proc``. A process that ends or that it cannot read is left out."""

    def __init__(self, root: Path = Path("/proc")) -> None:
        self.root = root
        self.own_pid = os.getpid()
        self.own_group = os.getpgrp()
        self.uid = os.geteuid()

    def processes(self) -> list[HostProcess]:
        try:
            pids = [int(name) for name in os.listdir(self.root) if name.isdigit()]
        except OSError as error:
            raise LaunchwrightError(
                "gpu.agent.reap", f"cannot list {self.root}", context={"root": str(self.root)}
            ) from error
        found = (self._read(pid) for pid in pids)
        return [process for process in found if process is not None]

    def _read(self, pid: int) -> HostProcess | None:
        folder = self.root / str(pid)
        try:
            if folder.stat().st_uid != self.uid:
                return None
            stat = (folder / "stat").read_bytes()
            environ = (folder / "environ").read_bytes()
        except (FileNotFoundError, ProcessLookupError, PermissionError):
            # It ended during the read, or the kernel hides it: the reaper leaves it alone.
            return None
        # ``pid (comm) state ppid pgrp ...``: comm may hold spaces and parentheses.
        fields = stat[stat.rindex(b")") + 2 :].split()
        if fields[0] in (b"Z", b"X"):
            return None
        return HostProcess(pid, int(fields[2]), _environ(environ))

    def signal_group(self, group: int, sig: signal.Signals) -> None:
        try:
            os.killpg(group, sig)
        except ProcessLookupError:
            return

    def signal_process(self, pid: int, sig: signal.Signals) -> None:
        try:
            os.kill(pid, sig)
        except ProcessLookupError:
            return


class OrphanReaper:
    """Ends each process that holds ``AGENT_ENV`` = ``key`` and a ``RUN_ENV`` other than ``run``.

    ``key`` names one agent of the host, so the reaper never touches the replicas of another
    agent with another state folder."""

    def __init__(
        self,
        table: ProcessTable,
        key: str,
        *,
        grace: float = GRACE_SECONDS,
        run: str | None = None,
        clock: Clock | None = None,
    ) -> None:
        self.table = table
        self.key = key
        self.grace = grace
        self.run = run or uuid.uuid4().hex
        self.clock: Clock = clock or SystemClock()

    @property
    def marker(self) -> dict[str, str]:
        """The env keys that each replica of this run gets."""
        return {AGENT_ENV: self.key, RUN_ENV: self.run}

    def _orphan(self, process: HostProcess) -> bool:
        run = process.env.get(RUN_ENV)
        return process.env.get(AGENT_ENV) == self.key and run is not None and run != self.run

    def _target(self, process: HostProcess) -> Target:
        """Never the group of the agent: an orphan in it gets its own signal."""
        if process.group <= 1 or process.group == self.table.own_group:
            return ("pid", process.pid)
        return ("group", process.group)

    def _scan(self, targets: set[Target]) -> dict[Target, HostProcess]:
        """The orphans and the processes of ``targets``, the first process of each target."""
        found: dict[Target, HostProcess] = {}
        for process in self.table.processes():
            if process.pid == self.table.own_pid:
                continue
            target = self._target(process)
            if self._orphan(process) or target in targets:
                found.setdefault(target, process)
        return found

    def _signal(self, target: Target, sig: signal.Signals) -> None:
        kind, number = target
        try:
            if kind == "group":
                self.table.signal_group(number, sig)
            else:
                self.table.signal_process(number, sig)
        except OSError as error:
            # One process the agent cannot signal must not keep the host from its replicas.
            log.warning(
                "cannot signal a replica of an earlier agent run",
                extra={kind: number, "signal": sig.name, "error": str(error)},
            )

    async def _wait(self, targets: set[Target], seconds: float) -> dict[Target, HostProcess]:
        deadline = self.clock.timestamp() + seconds
        while True:
            left = self._scan(targets)
            if not left or self.clock.timestamp() >= deadline:
                return left
            await self.clock.sleep(POLL_SECONDS)

    async def reap(self) -> list[Reaped]:
        """SIGTERM to each orphan, SIGKILL after ``grace`` seconds. Return what it ended."""
        targets = self._scan(set())
        for target in targets:
            self._signal(target, signal.SIGTERM)
        left = await self._wait(set(targets), self.grace) if targets else {}
        for target, process in left.items():
            targets.setdefault(target, process)
            self._signal(target, signal.SIGKILL)
        stuck = await self._wait(set(targets), KILL_WAIT_SECONDS) if left else {}
        if stuck:
            pids = sorted(p.pid for p in stuck.values())
            log.error("processes of an earlier agent run outlived SIGKILL", extra={"pids": pids})
        reaped = [self._reaped(t, p, t in left) for t, p in targets.items()]
        for one in reaped:
            log.warning(
                "ended a replica of an earlier agent run",
                extra={
                    "pid": one.pid,
                    "group": one.group,
                    "service": one.services,
                    "forced": one.forced,
                },
            )
        return reaped

    @staticmethod
    def _reaped(target: Target, process: HostProcess, forced: bool) -> Reaped:
        services = process.env.get(SERVICES_ENV) or process.env.get(SERVICE_ENV)
        group = target[1] if target[0] == "group" else None
        return Reaped(process.pid, group, services, forced)
