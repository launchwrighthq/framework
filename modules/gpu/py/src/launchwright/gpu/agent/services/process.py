"""Replica processes behind an interface, so the agent is tested with fake processes.

A replica runs the services of one agent entry in the interpreter of its family (one venv per
family). It reads them with ``replica_services()`` and claims the calls of each. It writes
its progress file: the mtime is its last sign of life, and the content ``1`` means that it holds
a call. ``SubprocessSpawner`` starts each replica in its own process group, so a kill also ends
the children of the replica. On Linux, a replica gets SIGTERM when the agent dies.
"""

from __future__ import annotations

import ctypes
import errno
import functools
import os
import signal
import subprocess
import sys
import threading
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Protocol

from launchwright.kernel import LaunchwrightError

#: The code that the interpreter runs: it imports ``module`` and calls ``function()``.
BOOTSTRAP = (
    "import importlib, sys; m, f = sys.argv[1].split(':', 1); "
    "getattr(importlib.import_module(m), f)()"
)
PROGRESS_ENV = "LW_REPLICA_PROGRESS"
#: The one service of a replica. A replica of several services gets no such key.
SERVICE_ENV = "LW_REPLICA_SERVICE"
#: The services of a replica, joined with commas.
SERVICES_ENV = "LW_REPLICA_SERVICES"
#: The ``prctl`` option that sets the signal of a child when its parent dies.
PR_SET_PDEATHSIG = 1


@dataclass(frozen=True)
class ReplicaSpec:
    #: The key of the agent entry: its first service.
    service: str
    index: int
    interpreter: str
    entry: str
    env: Mapping[str, str] = field(default_factory=dict)
    progress_file: Path | None = None
    #: More argv after ``entry``. The replica reads them as ``sys.argv[2:]``.
    args: tuple[str, ...] = ()
    #: Each service whose calls the replica claims. Empty means ``(service,)``.
    services: tuple[str, ...] = ()

    def __post_init__(self) -> None:
        if not self.services:
            object.__setattr__(self, "services", (self.service,))

    @property
    def argv(self) -> list[str]:
        return [self.interpreter, "-c", BOOTSTRAP, self.entry, *self.args]

    @property
    def service_env(self) -> dict[str, str]:
        """The service keys of the replica env. ``SERVICE_ENV`` only for one service, so code
        that claims ``LW_REPLICA_SERVICE`` alone fails in a shared process."""
        keys = {SERVICES_ENV: ",".join(self.services)}
        if len(self.services) == 1:
            keys[SERVICE_ENV] = self.services[0]
        return keys


def replica_services(env: Mapping[str, str] | None = None) -> list[str]:
    """The services of this replica, for ``claim``. Raise ``gpu.agent.services`` outside one."""
    given = os.environ if env is None else env
    if given.get(SERVICES_ENV):
        return given[SERVICES_ENV].split(",")
    if given.get(SERVICE_ENV):
        return [given[SERVICE_ENV]]
    raise LaunchwrightError(
        "gpu.agent.services",
        f"no {SERVICES_ENV} in the env: the host agent starts each replica with it",
    )


class ReplicaProcess(Protocol):
    pid: int

    def poll(self) -> int | None:
        """The exit code, or None while it runs."""
        ...

    def terminate(self) -> None:
        """Ask the replica to stop (SIGTERM to its process group)."""
        ...

    def kill(self) -> None:
        """End the replica now (SIGKILL to its process group)."""
        ...

    def progress_at(self) -> float | None:
        """The Unix time of the last progress, or None before the first one."""
        ...

    def busy(self) -> bool:
        """True while the replica holds a call."""
        ...


class ProcessSpawner(Protocol):
    def spawn(self, spec: ReplicaSpec) -> ReplicaProcess: ...


class SubprocessReplica:
    def __init__(self, process: subprocess.Popen[bytes], progress_file: Path | None) -> None:
        self.process = process
        self.pid = process.pid
        self.progress_file = progress_file

    def poll(self) -> int | None:
        return self.process.poll()

    def _signal(self, sig: signal.Signals) -> None:
        try:
            os.killpg(os.getpgid(self.pid), sig)
        except ProcessLookupError:
            # The group ended between the poll and the signal: the goal holds.
            return

    def terminate(self) -> None:
        self._signal(signal.SIGTERM)

    def kill(self) -> None:
        self._signal(signal.SIGKILL)

    def progress_at(self) -> float | None:
        if self.progress_file is None:
            return None
        try:
            return self.progress_file.stat().st_mtime
        except FileNotFoundError:
            return None

    def busy(self) -> bool:
        if self.progress_file is None:
            return False
        try:
            return self.progress_file.read_text(encoding="utf-8").strip() == "1"
        except FileNotFoundError:
            return False


@functools.cache
def _libc() -> ctypes.CDLL:
    return ctypes.CDLL(None, use_errno=True)


def die_with_agent() -> Callable[[], None] | None:
    """The ``preexec_fn`` that gives a replica SIGTERM when the agent dies, or None.

    Linux sends the signal when the thread that forked the child ends, not the process. So only
    a spawn on the main thread gets it: the asyncio loop of ``lw-gpu-agent`` runs there, and the
    main thread lives as long as the agent. The hook calls only ``prctl``, which the parent
    looked up, and ``getppid``, so the child takes no import or logging lock of another thread.
    """
    if not sys.platform.startswith("linux"):
        return None
    if threading.current_thread() is not threading.main_thread():
        return None
    prctl = _libc().prctl
    agent = os.getpid()

    def hook() -> None:
        if prctl(PR_SET_PDEATHSIG, ctypes.c_ulong(signal.SIGTERM)) != 0:
            raise OSError(ctypes.get_errno(), "prctl(PR_SET_PDEATHSIG) failed")
        if os.getppid() != agent:
            # The agent died before the prctl call, so no signal comes.
            raise OSError(errno.ESRCH, "the host agent ended before the replica started")

    return hook


class SubprocessSpawner:
    """Starts each replica as ``<interpreter> -c <bootstrap> <entry>`` in a new session."""

    def __init__(self, base_env: Mapping[str, str], cwd: str | None = None) -> None:
        self.base_env = dict(base_env)
        self.cwd = cwd

    def spawn(self, spec: ReplicaSpec) -> ReplicaProcess:
        env = {**self.base_env, **spec.env, **spec.service_env}
        if spec.progress_file is not None:
            spec.progress_file.parent.mkdir(parents=True, exist_ok=True)
            spec.progress_file.unlink(missing_ok=True)
            env[PROGRESS_ENV] = str(spec.progress_file)
        argv: Sequence[str] = spec.argv
        try:
            # No timeout: a replica serves until the agent stops it. The agent kills a replica
            # whose progress file stays silent past ``stallSeconds``.
            process = subprocess.Popen(
                list(argv),
                env=env,
                cwd=self.cwd,
                start_new_session=True,
                preexec_fn=die_with_agent(),
            )
        except (OSError, subprocess.SubprocessError) as error:
            raise LaunchwrightError(
                "gpu.agent.spawn",
                f"cannot start a replica of {spec.service}",
                context={"service": spec.service, "interpreter": spec.interpreter},
            ) from error
        return SubprocessReplica(process, spec.progress_file)
