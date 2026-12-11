"""A server process that a worker spawns and waits for: a served engine or a ComfyUI server."""

from __future__ import annotations

import subprocess
from collections.abc import Callable, Mapping, Sequence
from typing import IO, Protocol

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


def env_matcher(entries: Sequence[str]) -> Callable[[str], bool]:
    """A test for a variable name. An entry is a name, or a prefix that ends in ``*``:
    ``AWS_*`` matches every name that starts with ``AWS_``, and ``*`` matches every name."""
    names = {entry for entry in entries if not entry.endswith("*")}
    prefixes = tuple(entry[:-1] for entry in entries if entry.endswith("*"))
    return lambda name: name in names or name.startswith(prefixes)


def child_env(
    base: Mapping[str, str],
    withhold: Sequence[str],
    extra: Mapping[str, str],
    allow: Sequence[str] = ("*",),
) -> dict[str, str]:
    """The environment of a child: the names of ``base`` that ``allow`` matches, without the
    names that ``withhold`` matches, then ``extra``. Both take the entries of ``env_matcher``."""
    allowed = env_matcher(allow)
    withheld = env_matcher(withhold)
    kept = {name: value for name, value in base.items() if allowed(name) and not withheld(name)}
    return {**kept, **extra}


def spawn_process(
    command: Sequence[str],
    *,
    code: str = "ai-media.served.spawn",
    env: Mapping[str, str] | None = None,
    cwd: str | None = None,
    log: IO[bytes] | None = None,
) -> Process:
    """Start the command. ``env`` is its whole environment, default the one of this process.
    ``cwd`` is its folder. ``log`` takes its stdout and stderr, default the output of this
    process. A command or a folder that does not exist raises ``code``."""
    try:
        # No timeout: the server runs until its stop. ``wait_ready`` bounds the wait for
        # readiness.
        return subprocess.Popen(
            list(command),
            env=None if env is None else dict(env),
            cwd=cwd,
            stdout=log,
            stderr=subprocess.STDOUT if log is not None else None,
        )
    except OSError as e:
        context = {"binary": command[0]} if cwd is None else {"binary": command[0], "cwd": cwd}
        raise LaunchwrightError(
            code, f"Cannot start '{command[0]}': {e.strerror}", context=context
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
