"""A server process that a worker spawns and waits for: a served engine or a ComfyUI server."""

from __future__ import annotations

import subprocess
from collections.abc import Callable, Sequence
from typing import Protocol

from launchwright.kernel import LaunchwrightError

#: A bind address that takes connections on every interface. A client calls loopback instead.
ANY_HOST = ("0.0.0.0", "::")


class Process(Protocol):
    """The part of ``subprocess.Popen`` that a server uses."""

    def poll(self) -> int | None: ...

    def terminate(self) -> None: ...

    def kill(self) -> None: ...

    def wait(self, timeout: float | None = None) -> int: ...


Spawn = Callable[[Sequence[str]], Process]


def client_host(host: str) -> str:
    """The host that a client calls for a server that binds ``host``."""
    return "127.0.0.1" if host in ANY_HOST else host


def spawn_process(command: Sequence[str], *, code: str = "ai-media.served.spawn") -> Process:
    """Start the command. Its output goes to the output of this process."""
    try:
        # No timeout: the server runs until its stop. ``wait_ready`` bounds the wait for
        # readiness.
        return subprocess.Popen(list(command))
    except OSError as e:
        raise LaunchwrightError(
            code, f"Cannot start '{command[0]}': {e.strerror}", context={"binary": command[0]}
        ) from e


def wait_ready(
    process: Process,
    ready: Callable[[], bool],
    *,
    timeout: float,
    poll_seconds: float,
    sleep: Callable[[float], None],
    clock: Callable[[], float],
    exited: Callable[[int], LaunchwrightError],
    timed_out: Callable[[], LaunchwrightError],
) -> None:
    """Poll ``ready`` until it is true. Raise ``exited(code)`` when the process stops first, and
    ``timed_out()`` after ``timeout`` seconds."""
    deadline = clock() + timeout
    while not ready():
        code = process.poll()
        if code is not None:
            raise exited(code)
        if clock() >= deadline:
            raise timed_out()
        sleep(poll_seconds)


def stop_process(process: Process | None, grace: float) -> None:
    """Stop a running process: SIGTERM, then SIGKILL after ``grace`` seconds."""
    if process is None or process.poll() is not None:
        return
    process.terminate()
    try:
        process.wait(timeout=grace)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait()
