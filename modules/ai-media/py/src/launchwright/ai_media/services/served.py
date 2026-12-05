"""A served engine: one ``vllm serve`` or SGLang process that gives an OpenAI-compatible API.

``start`` spawns the process and waits until ``GET /health`` answers 200 and ``GET /v1/models``
lists the served model. ``llm_profile`` gives the ``llm`` profile of the endpoint, so the
``openai-compatible`` chat driver of ``llm`` calls the engine.
"""

from __future__ import annotations

import time
from collections.abc import Callable, Mapping
from types import TracebackType
from typing import Any

import httpx
from launchwright.ai_media.settings import ServedSettings
from launchwright.kernel import LaunchwrightError

from .http import HttpApi
from .process import ANY_HOST, Process, Spawn, client_host, spawn_process, stop_process, wait_ready

__all__ = ["ANY_HOST", "Process", "ServedEngine", "Spawn", "spawn_process"]

#: The interpreter that runs ``-m sglang.launch_server`` when the settings name no ``binary``.
SGLANG_BINARY = "python"

#: Per family, the flags of ``gpuMemoryUtilization``, ``maxModelLen`` and ``tensorParallelSize``.
#: The other flags have one name in both servers.
FAMILY_FLAGS: dict[str, tuple[str, str, str]] = {
    "vllm": ("--gpu-memory-utilization", "--max-model-len", "--tensor-parallel-size"),
    "sglang": ("--mem-fraction-static", "--context-length", "--tp-size"),
}


class ServedEngine:
    """One served engine. ``spawn``, ``client``, ``sleep`` and ``clock`` are for tests."""

    def __init__(
        self,
        name: str,
        settings: ServedSettings | Mapping[str, Any],
        *,
        spawn: Spawn = spawn_process,
        client: httpx.Client | None = None,
        sleep: Callable[[float], None] = time.sleep,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.name = name
        self.settings = (
            settings
            if isinstance(settings, ServedSettings)
            else ServedSettings.model_validate(dict(settings))
        )
        self.origin = f"http://{client_host(self.settings.host)}:{self.settings.port}"
        self.api = HttpApi(f"served.{name}", self.origin, timeout=10.0, client=client)
        self.process: Process | None = None
        self._spawn = spawn
        self._sleep = sleep
        self._clock = clock

    @property
    def model_name(self) -> str:
        """The model name that a client sends: ``servedModelName``, else ``model``."""
        return self.settings.served_model_name or self.settings.model

    @property
    def base_url(self) -> str:
        """The OpenAI-compatible base URL, with ``/v1``."""
        return f"{self.origin}/v1"

    def command(self) -> list[str]:
        """The server command line of the settings: ``vllm serve``, or SGLang for that family."""
        s = self.settings
        if s.family == "sglang":
            binary = s.binary if "binary" in s.model_fields_set else SGLANG_BINARY
            head = [binary, "-m", "sglang.launch_server", "--model-path", s.model]
        else:
            head = [s.binary, "serve", s.model]
        memory_flag, length_flag, parallel_flag = FAMILY_FLAGS[s.family]
        flags: list[tuple[str, object | None]] = [
            ("--host", s.host),
            ("--port", s.port),
            ("--served-model-name", s.served_model_name),
            (memory_flag, s.gpu_memory_utilization),
            (length_flag, s.max_model_len),
            (parallel_flag, s.tensor_parallel_size),
            ("--dtype", s.dtype),
        ]
        args = [part for flag, value in flags if value is not None for part in (flag, str(value))]
        return [*head, *args, *s.args]

    def llm_profile(self) -> dict[str, str]:
        """The profile of section ``llm`` that calls this engine. The engine needs no key."""
        return {
            "driver": "openai-compatible",
            "baseUrl": self.base_url,
            "defaultModel": self.model_name,
        }

    def ready(self) -> bool:
        """True when the server answers ``/health`` and lists the served model."""
        try:
            self.api.request("GET", "health")
            body = self.api.json("GET", "v1/models")
        except LaunchwrightError as e:
            if e.code in ("ai-media.http.failed", "ai-media.http.status"):
                return False
            raise
        data = body.get("data") if isinstance(body, Mapping) else None
        return isinstance(data, list) and any(
            isinstance(m, Mapping) and m.get("id") == self.model_name for m in data
        )

    def start(self) -> None:
        """Spawn the server and wait until it is ready.

        Raise ``ai-media.served.exited`` when the process stops first, and
        ``ai-media.served.timeout`` after ``startupTimeout`` seconds. Any error of the wait,
        those two included, stops the process.
        """
        if self.process is not None and self.process.poll() is None:
            raise self._error("ai-media.served.running", f"served engine '{self.name}' runs")
        self.process = self._spawn(self.command())
        try:
            self._wait_ready(self.process)
        except BaseException:
            self.stop()
            raise

    def _wait_ready(self, process: Process) -> None:
        wait_ready(
            process,
            self.ready,
            timeout=self.settings.startup_timeout,
            poll_seconds=self.settings.poll_seconds,
            sleep=self._sleep,
            clock=self._clock,
            exited=lambda code: self._error(
                "ai-media.served.exited",
                f"served engine '{self.name}' exited with code {code} before it was ready",
                exit_code=code,
            ),
            timed_out=lambda: self._error(
                "ai-media.served.timeout",
                f"served engine '{self.name}' was not ready in {self.settings.startup_timeout} s",
            ),
        )

    def stop(self, grace: float = 30.0) -> None:
        """Stop the server: SIGTERM, then SIGKILL after ``grace`` seconds."""
        process, self.process = self.process, None
        stop_process(process, grace)

    def __enter__(self) -> ServedEngine:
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
        return LaunchwrightError(
            code, message, context={"engine": self.name, "url": self.base_url, **context}
        )
