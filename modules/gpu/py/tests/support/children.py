"""Real child interpreters of an integration test, each in its own session."""

from __future__ import annotations

import contextlib
import os
import select
import signal
import subprocess
import sys
from collections.abc import Mapping


class Children:
    """Starts child interpreters and watches processes. ``close`` kills every group it knows."""

    def __init__(self) -> None:
        self.popens: list[subprocess.Popen[bytes]] = []
        self.groups: list[int] = []
        self.pidfds: list[int] = []

    def start(self, code: str, env: Mapping[str, str]) -> subprocess.Popen[bytes]:
        """Run ``code`` in a new interpreter and session. Its stdout is a pipe."""
        process = subprocess.Popen(
            [sys.executable, "-c", code],
            env=dict(env),
            stdout=subprocess.PIPE,
            start_new_session=True,
        )
        self.popens.append(process)
        self.groups.append(process.pid)
        return process

    def watch(self, pid: int) -> int:
        """A pidfd of ``pid``, which also sees the exit of a process that is no child."""
        self.groups.append(pid)
        fd = os.pidfd_open(pid)
        self.pidfds.append(fd)
        return fd

    def close(self) -> None:
        for group in self.groups:
            # A group that ended, or a pid that leads no group, needs no kill.
            with contextlib.suppress(ProcessLookupError):
                os.killpg(group, signal.SIGKILL)
        for process in self.popens:
            process.wait()
            if process.stdout is not None:
                process.stdout.close()
        for fd in self.pidfds:
            os.close(fd)


def ended(pidfd: int, seconds: float) -> bool:
    """Whether the process of ``pidfd`` exits within ``seconds``."""
    ready, _, _ = select.select([pidfd], [], [], seconds)
    return bool(ready)
