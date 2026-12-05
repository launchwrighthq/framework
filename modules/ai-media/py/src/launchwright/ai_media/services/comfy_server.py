"""A ComfyUI server that a GPU worker starts: ``start`` spawns the command and waits until the
ready path answers 200, and ``stop`` ends it. A ``comfyui`` driver then calls ``base_url``."""

from __future__ import annotations

import time
from collections.abc import Callable, Mapping
from functools import partial
from types import TracebackType
from typing import Any

import httpx
from launchwright.kernel import LaunchwrightError
from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

from .http import HttpApi
from .process import Process, Spawn, client_host, spawn_process, stop_process, wait_ready

SPAWN: Spawn = partial(spawn_process, code="ai-media.comfyui.spawn")


class ComfyServerSettings(BaseModel):
    """One ComfyUI server. ``command`` is the argv, for example
    ``["python", "/opt/comfyui/main.py", "--listen", "0.0.0.0", "--port", "8188"]``."""

    model_config = ConfigDict(extra="forbid", alias_generator=to_camel, populate_by_name=True)

    command: list[str] = Field(min_length=1)
    host: str = Field(default="127.0.0.1", min_length=1)
    port: int = Field(default=8188, gt=0, le=65535)
    ready_path: str = Field(default="/system_stats", pattern=r"^/")
    startup_timeout: float = Field(default=900.0, gt=0)
    poll_seconds: float = Field(default=2.0, ge=0)


class ComfyServer:
    """One ComfyUI server process. ``spawn``, ``client``, ``sleep`` and ``clock`` are for tests."""

    def __init__(
        self,
        settings: ComfyServerSettings | Mapping[str, Any],
        *,
        spawn: Spawn = SPAWN,
        client: httpx.Client | None = None,
        sleep: Callable[[float], None] = time.sleep,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.settings = (
            settings
            if isinstance(settings, ComfyServerSettings)
            else ComfyServerSettings.model_validate(dict(settings))
        )
        self.base_url = f"http://{client_host(self.settings.host)}:{self.settings.port}"
        self.api = HttpApi("comfyui.server", self.base_url, timeout=10.0, client=client)
        self.process: Process | None = None
        self._spawn = spawn
        self._sleep = sleep
        self._clock = clock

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
        wait stops the process.
        """
        if self.process is not None and self.process.poll() is None:
            raise self._error("ai-media.comfyui.running", "the ComfyUI server runs")
        self.process = self._spawn(self.settings.command)
        try:
            wait_ready(
                self.process,
                self.ready,
                timeout=self.settings.startup_timeout,
                poll_seconds=self.settings.poll_seconds,
                sleep=self._sleep,
                clock=self._clock,
                exited=lambda code: self._error(
                    "ai-media.comfyui.exited",
                    f"the ComfyUI server exited with code {code} before it was ready",
                    exit_code=code,
                ),
                timed_out=lambda: self._error(
                    "ai-media.comfyui.start_timeout",
                    f"the ComfyUI server was not ready in {self.settings.startup_timeout} s",
                ),
            )
        except BaseException:
            self.stop()
            raise

    def stop(self, grace: float = 30.0) -> None:
        """Stop the server: SIGTERM, then SIGKILL after ``grace`` seconds."""
        process, self.process = self.process, None
        stop_process(process, grace)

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

    def _error(self, code: str, message: str, **context: Any) -> LaunchwrightError:
        return LaunchwrightError(code, message, context={"url": self.base_url, **context})
