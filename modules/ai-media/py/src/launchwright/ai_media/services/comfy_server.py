"""A ComfyUI server that a GPU worker starts and supervises.

``start`` spawns the command and waits until the ready path answers 200, and ``stop`` ends it.
``check`` is one supervision pass: it marks a server that exited or that fails its ready probe
``down`` and starts it again within the limits of ``restart``. A ``comfyui`` driver calls
``base_url``, and a caller asks ``require`` before a call.
"""

from __future__ import annotations

import logging
import os
import threading
import time
from collections.abc import Callable, Mapping
from functools import partial
from pathlib import Path
from types import TracebackType
from typing import IO, Any, Literal

import httpx
from launchwright.kernel import LaunchwrightError
from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

from .http import HttpApi
from .process import Process, child_env, client_host, spawn_process, stop_process, wait_ready

#: Starts the command. ``ComfyServer`` passes ``env`` by keyword, and ``cwd`` and ``log`` only
#: when their setting is set.
type Spawn = Callable[..., Process]

SPAWN: Spawn = partial(spawn_process, code="ai-media.comfyui.spawn")

#: ``stopped``: not started, or after ``stop``. ``starting``: spawned, not ready yet. ``ready``:
#: the last probe answered 200. ``down``: it waits for its next start. ``failed``: it went down
#: more than ``restart.maxRestarts`` times and stays down until ``start``.
type ServerState = Literal["stopped", "starting", "ready", "down", "failed"]

_log = logging.getLogger("launchwright.ai_media")

#: The variables of this process that a ComfyUI server gets by default.
PASS_ENV = (
    "PATH",
    "HOME",
    "LANG",
    "LC_*",
    "TMPDIR",
    "LD_LIBRARY_PATH",
    "PYTHONPATH",
    "VIRTUAL_ENV",
    "CUDA_*",
    "NVIDIA_*",
    "HF_*",
)


class RestartSettings(BaseModel):
    """When ``check`` starts a server that went down. The default restarts nothing."""

    model_config = ConfigDict(extra="forbid", alias_generator=to_camel, populate_by_name=True)

    #: The starts after a failure before the server is ``failed``. 0: no restart.
    max_restarts: int = Field(default=0, ge=0)
    #: The seconds before the first restart. Each further restart doubles the wait.
    backoff_seconds: float = Field(default=5.0, ge=0)
    backoff_max_seconds: float = Field(default=300.0, ge=0)
    #: A server that stayed ready this many seconds starts its restart count again.
    stable_seconds: float = Field(default=600.0, ge=0)


class ComfyServerSettings(BaseModel):
    """One ComfyUI server. ``command`` is the argv, for example
    ``["python", "/opt/comfyui/main.py", "--listen", "127.0.0.1", "--port", "8188"]``. ComfyUI has
    no authentication, so it listens on loopback."""

    model_config = ConfigDict(extra="forbid", alias_generator=to_camel, populate_by_name=True)

    command: list[str] = Field(min_length=1)
    host: str = Field(default="127.0.0.1", min_length=1)
    port: int = Field(default=8188, gt=0, le=65535)
    ready_path: str = Field(default="/system_stats", pattern=r"^/")
    startup_timeout: float = Field(default=900.0, gt=0)
    poll_seconds: float = Field(default=2.0, ge=0)
    #: The folder that the server starts in. None: the folder of this process.
    cwd: str | None = Field(default=None, min_length=1)
    #: Variables that the server gets on top of the variables that ``pass_env`` keeps.
    env: dict[str, str] = Field(default_factory=dict)
    #: Variables of this process that the server gets: a name, or a prefix that ends in ``*``.
    #: ``["*"]`` passes every variable. Custom nodes are third-party code, so the default keeps
    #: out the broker token, the join key and every cloud key.
    pass_env: list[str] = Field(default_factory=lambda: list(PASS_ENV))
    #: Variables of this process that the server does not get: a name, or a prefix that ends
    #: in ``*``, for example ``["LW_BROKER_TOKEN", "AWS_*"]``.
    withhold_env: list[str] = Field(default_factory=list)
    #: The file that takes the output of the server, appended. None: the output of this process.
    log_file: str | None = Field(default=None, min_length=1)
    restart: RestartSettings = Field(default_factory=RestartSettings)
    #: Above 0: after ``start``, a daemon thread runs ``check`` at this interval in seconds.
    watch_seconds: float = Field(default=0.0, ge=0)


class ComfyServer:
    """One ComfyUI server process. ``state`` is what ``start``, ``stop`` and the last ``check``
    saw. ``spawn``, ``client``, ``sleep``, ``clock`` and ``environ`` are for tests."""

    def __init__(
        self,
        settings: ComfyServerSettings | Mapping[str, Any],
        *,
        spawn: Spawn = SPAWN,
        client: httpx.Client | None = None,
        sleep: Callable[[float], None] = time.sleep,
        clock: Callable[[], float] = time.monotonic,
        environ: Mapping[str, str] | None = None,
    ) -> None:
        self.settings = (
            settings
            if isinstance(settings, ComfyServerSettings)
            else ComfyServerSettings.model_validate(dict(settings))
        )
        self.base_url = f"http://{client_host(self.settings.host)}:{self.settings.port}"
        self.api = HttpApi("comfyui.server", self.base_url, timeout=10.0, client=client)
        self.process: Process | None = None
        self.state: ServerState = "stopped"
        #: The times the server went down since its start or since it was stable.
        self.restarts = 0
        self._spawn = spawn
        self._sleep = sleep
        self._clock = clock
        self._environ = environ
        self._output: IO[bytes] | None = None
        self._next_start = 0.0
        self._ready_since = 0.0
        self._deadline = 0.0
        self._lock = threading.RLock()
        self._stopped = threading.Event()
        self._watcher: threading.Thread | None = None

    def ready(self) -> bool:
        """True when the ready path answers 200."""
        try:
            response = self.api.request("GET", self.settings.ready_path.lstrip("/"))
        except LaunchwrightError as e:
            if e.code in ("ai-media.http.failed", "ai-media.http.status"):
                return False
            raise
        return response.status_code == 200

    def start(self) -> None:
        """Spawn the server and wait until it is ready.

        Raise ``ai-media.comfyui.exited`` when the process stops first, and
        ``ai-media.comfyui.start_timeout`` after ``startupTimeout`` seconds. Any error of the
        wait stops the process. With ``watchSeconds`` above 0, a daemon thread then runs
        ``check`` at that interval until ``stop``, or until the server is ``failed``.
        """
        s = self.settings
        # The lock of ``check``: a watch thread that restarts the server spawns no second one.
        with self._lock:
            if self.process is not None and self.process.poll() is None:
                raise self._error("ai-media.comfyui.running", "the ComfyUI server runs")
            self._stopped.clear()
            self.restarts = 0
            try:
                process = self._launch()
            except BaseException:
                self._stopped.set()
                self._halt(30.0)
                raise
        try:
            wait_ready(
                process,
                self.ready,
                timeout=s.startup_timeout,
                poll_seconds=s.poll_seconds,
                sleep=self._sleep,
                clock=self._clock,
                exited=lambda code: self._error(
                    "ai-media.comfyui.exited",
                    f"the ComfyUI server exited with code {code} before it was ready",
                    exit_code=code,
                ),
                timed_out=lambda: self._error(
                    "ai-media.comfyui.start_timeout",
                    f"the ComfyUI server was not ready in {s.startup_timeout} s",
                ),
            )
        except BaseException:
            self.stop()
            raise
        self._mark_ready()
        watching = self._watcher is not None and self._watcher.is_alive()
        if s.watch_seconds > 0 and not watching:
            self._watcher = threading.Thread(target=self._watch, name="comfyui-watch", daemon=True)
            self._watcher.start()

    def check(self) -> ServerState:
        """One supervision pass after ``start``. It returns the state and sleeps nothing: it
        waits only for a process that it ends.

        A ``ready`` server whose process exited, or whose ready probe fails, goes ``down``. A
        ``down`` server starts again after its backoff and is ``starting`` until a later pass
        sees it ready, exited or over ``startupTimeout``. A server that went down more than
        ``restart.maxRestarts`` times is ``failed``.
        """
        with self._lock:
            if self.state == "ready":
                code = self.process.poll() if self.process is not None else 0
                if code is not None:
                    self._down("exited", exit_code=code)
                elif not self.ready():
                    self._down("not_ready")
                elif self._clock() - self._ready_since >= self.settings.restart.stable_seconds:
                    self.restarts = 0
            elif self.state == "starting" and self.process is not None:
                code = self.process.poll()
                if code is not None:
                    self._down("exited", exit_code=code)
                elif self.ready():
                    self._mark_ready()
                elif self._clock() >= self._deadline:
                    self._down("start_timeout")
            if self.state == "down" and self._clock() >= self._next_start:
                try:
                    self._launch()
                except LaunchwrightError as e:
                    self._down("spawn", code=e.code)
            return self.state

    def require(self) -> None:
        """Raise ``ai-media.comfyui.unavailable`` unless the state is ``ready``. The error has
        ``retryable`` true in its context: a later call, or another host, can pass."""
        state = self.state
        if state != "ready":
            raise self._error(
                "ai-media.comfyui.unavailable",
                f"the ComfyUI server is {state}",
                state=state,
                retryable=True,
            )

    def stop(self, grace: float = 30.0) -> None:
        """Stop the server: SIGTERM, then SIGKILL after ``grace`` seconds. It ends the watch
        thread and closes the log file."""
        self._stopped.set()
        watcher, self._watcher = self._watcher, None
        if watcher is not None and watcher is not threading.current_thread():
            watcher.join()
        with self._lock:
            self._halt(grace)

    def _halt(self, grace: float) -> None:
        self._end(grace)
        self.state = "stopped"
        if self._output is not None:
            self._output.close()
            self._output = None

    def __enter__(self) -> ComfyServer:
        self.start()
        return self

    def __exit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        tb: TracebackType | None,
    ) -> None:
        self.stop()

    def _launch(self) -> Process:
        s = self.settings
        self.state = "starting"
        base = os.environ if self._environ is None else self._environ
        options: dict[str, Any] = {"env": child_env(base, s.withhold_env, s.env, s.pass_env)}
        if s.cwd is not None:
            options["cwd"] = s.cwd
        if s.log_file is not None:
            options["log"] = self._log_output(s.log_file)
        process = self.process = self._spawn(s.command, **options)
        self._deadline = self._clock() + s.startup_timeout
        return process

    def _log_output(self, log_file: str) -> IO[bytes]:
        if self._output is None:
            path = Path(log_file)
            try:
                path.parent.mkdir(parents=True, exist_ok=True)
                self._output = open(path, "ab", opener=_private_file)  # noqa: SIM115
            except OSError as e:
                raise self._error(
                    "ai-media.comfyui.spawn",
                    f"Cannot open the log file '{log_file}': {e.strerror}",
                    log_file=log_file,
                ) from e
        return self._output

    def _mark_ready(self) -> None:
        self.state = "ready"
        self._ready_since = self._clock()

    def _down(self, reason: str, **fields: Any) -> None:
        self._end(30.0)
        self.restarts += 1
        restart = self.settings.restart
        if self.restarts > restart.max_restarts:
            self.state = "failed"
        else:
            delay = restart.backoff_seconds * 2 ** (self.restarts - 1)
            self._next_start = self._clock() + min(restart.backoff_max_seconds, delay)
            self.state = "down"
        _log.warning(
            "ai-media.comfyui.down",
            extra={"reason": reason, "state": self.state, "restarts": self.restarts, **fields},
        )

    def _end(self, grace: float) -> None:
        process, self.process = self.process, None
        stop_process(process, grace)

    def _watch(self) -> None:
        # The server is a child of this process, so each replica runs this timer for its own.
        while not self._stopped.wait(self.settings.watch_seconds):
            if self.check() == "failed":
                return

    def _error(self, code: str, message: str, **context: Any) -> LaunchwrightError:
        return LaunchwrightError(code, message, context={"url": self.base_url, **context})


def _private_file(path: str, flags: int) -> int:
    # The output holds prompts and file names, so only the owner reads it, also a file that an
    # older release made with the mode of the umask.
    fd = os.open(path, flags, 0o600)
    os.fchmod(fd, 0o600)
    return fd
