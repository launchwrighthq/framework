import subprocess
from collections.abc import Callable, Sequence

import pytest
import respx
from launchwright.ai_media import AiMedia, ServedEngine, ServedSettings
from launchwright.ai_media.testing import raises

Recorded = Callable[[str], respx.MockRouter]
SETTINGS = ServedSettings(model="Qwen/Qwen3-8B", served_model_name="chat", poll_seconds=1)


class FakeProcess:
    """Stands in for ``subprocess.Popen``. ``exit_code`` is what ``poll`` gives."""

    def __init__(self, exit_code: int | None = None, *, hangs: bool = False) -> None:
        self.exit_code = exit_code
        self.hangs = hangs
        self.signals: list[str] = []

    def poll(self) -> int | None:
        return self.exit_code

    def terminate(self) -> None:
        self.signals.append("TERM")

    def kill(self) -> None:
        self.signals.append("KILL")
        self.exit_code = -9

    def wait(self, timeout: float | None = None) -> int:
        if self.hangs and timeout is not None:
            raise subprocess.TimeoutExpired("vllm", timeout)
        self.exit_code = -15 if self.exit_code is None else self.exit_code
        return self.exit_code


class Clock:
    def __init__(self) -> None:
        self.now = 0.0

    def sleep(self, seconds: float) -> None:
        self.now += seconds


def engine(
    process: FakeProcess, clock: Clock, settings: ServedSettings = SETTINGS
) -> tuple[ServedEngine, list[Sequence[str]]]:
    spawned: list[Sequence[str]] = []

    def spawn(command: Sequence[str]) -> FakeProcess:
        spawned.append(command)
        return process

    served = ServedEngine("chat", settings, spawn=spawn, sleep=clock.sleep, clock=lambda: clock.now)
    return served, spawned


def test_command_holds_the_flags_of_the_settings() -> None:
    settings = ServedSettings.model_validate(
        {
            "model": "Qwen/Qwen3-8B",
            "servedModelName": "chat",
            "port": 8011,
            "gpuMemoryUtilization": 0.85,
            "maxModelLen": 32768,
            "args": ["--enable-prefix-caching"],
        }
    )
    assert ServedEngine("chat", settings).command() == [
        "vllm",
        "serve",
        "Qwen/Qwen3-8B",
        "--host",
        "127.0.0.1",
        "--port",
        "8011",
        "--served-model-name",
        "chat",
        "--gpu-memory-utilization",
        "0.85",
        "--max-model-len",
        "32768",
        "--enable-prefix-caching",
    ]


def test_llm_profile_points_the_openai_compatible_driver_at_the_engine() -> None:
    settings = ServedSettings(model="Qwen/Qwen3-8B", host="0.0.0.0", port=8011)
    assert ServedEngine("chat", settings).llm_profile() == {
        "driver": "openai-compatible",
        "baseUrl": "http://127.0.0.1:8011/v1",
        "defaultModel": "Qwen/Qwen3-8B",
    }


def test_start_waits_for_health_and_the_served_model(recorded: Recorded) -> None:
    routes = recorded("vllm-served.json")
    clock = Clock()
    served, spawned = engine(FakeProcess(), clock)
    served.start()
    assert spawned == [served.command()]
    health = [c for c in routes.calls if c.request.url.path == "/health"]
    assert len(health) == 2
    assert clock.now == SETTINGS.poll_seconds


def test_start_raises_exited_when_the_process_stops_first(recorded: Recorded) -> None:
    recorded("vllm-served.json")
    served, _ = engine(FakeProcess(exit_code=1), Clock())
    error = raises("ai-media.served.exited", served.start)
    assert error.context["exit_code"] == 1
    assert served.process is None


def test_start_times_out_while_the_served_name_is_missing_and_stops_the_process(
    recorded: Recorded,
) -> None:
    recorded("vllm-served.json")
    process = FakeProcess()
    settings = SETTINGS.model_copy(update={"served_model_name": "other", "startup_timeout": 2.0})
    served, _ = engine(process, Clock(), settings)
    raises("ai-media.served.timeout", served.start)
    assert process.signals == ["TERM"]
    assert served.process is None


def test_start_stops_the_process_when_the_ready_check_raises() -> None:
    process = FakeProcess()
    with respx.mock(assert_all_mocked=True) as router:
        router.get("http://127.0.0.1:8000/health").respond(200)
        router.get("http://127.0.0.1:8000/v1/models").respond(200, text="<html>proxy</html>")
        served, _ = engine(process, Clock())
        raises("ai-media.http.body", served.start)
    assert process.signals == ["TERM"]
    assert served.process is None


def test_start_stops_the_process_when_the_wait_is_interrupted(recorded: Recorded) -> None:
    recorded("vllm-served.json")
    process = FakeProcess()

    def interrupt(seconds: float) -> None:
        raise KeyboardInterrupt

    served = ServedEngine(
        "chat", SETTINGS, spawn=lambda command: process, sleep=interrupt, clock=lambda: 0.0
    )
    with pytest.raises(KeyboardInterrupt):
        served.start()
    assert process.signals == ["TERM"]
    assert served.process is None


def test_stop_kills_a_process_that_ignores_sigterm() -> None:
    process = FakeProcess(hangs=True)
    served, _ = engine(process, Clock())
    served.process = process
    served.stop(grace=1.0)
    assert process.signals == ["TERM", "KILL"]
    assert served.process is None


def test_ai_media_gives_a_served_engine_by_name() -> None:
    media = AiMedia({"served": {"chat": {"model": "Qwen/Qwen3-8B", "port": 8011}}})
    assert media.served("chat").base_url == "http://127.0.0.1:8011/v1"
    error = raises("ai-media.served.unknown", lambda: media.served("vision"))
    assert error.context["known"] == ["chat"]


def test_ai_media_gives_one_engine_per_name_so_stop_ends_the_started_process() -> None:
    media = AiMedia({"served": {"chat": {"model": "Qwen/Qwen3-8B", "port": 8011}}})
    process = FakeProcess()
    assert media.served("chat") is media.served("chat")
    media.served("chat").process = process
    media.served("chat").stop()
    assert process.signals == ["TERM"]


def test_settings_refuse_a_port_outside_the_range() -> None:
    with pytest.raises(ValueError, match="port"):
        ServedSettings.model_validate({"model": "m", "port": 70000})


def test_command_starts_an_sglang_server_for_the_family_sglang() -> None:
    settings = ServedSettings.model_validate(
        {
            "family": "sglang",
            "model": "Qwen/Qwen3-8B",
            "servedModelName": "chat",
            "port": 8011,
            "gpuMemoryUtilization": 0.85,
            "maxModelLen": 32768,
            "tensorParallelSize": 2,
            "dtype": "bfloat16",
            "args": ["--enable-metrics"],
        }
    )
    assert ServedEngine("chat", settings).command() == [
        "python",
        "-m",
        "sglang.launch_server",
        "--model-path",
        "Qwen/Qwen3-8B",
        "--host",
        "127.0.0.1",
        "--port",
        "8011",
        "--served-model-name",
        "chat",
        "--mem-fraction-static",
        "0.85",
        "--context-length",
        "32768",
        "--tp-size",
        "2",
        "--dtype",
        "bfloat16",
        "--enable-metrics",
    ]


def test_command_runs_sglang_with_the_binary_of_the_settings() -> None:
    settings = ServedSettings(family="sglang", model="m", binary="/opt/venv/bin/python")
    assert ServedEngine("chat", settings).command()[:3] == [
        "/opt/venv/bin/python",
        "-m",
        "sglang.launch_server",
    ]


def test_settings_refuse_a_family_that_is_not_vllm_or_sglang() -> None:
    with pytest.raises(ValueError, match="family"):
        ServedSettings.model_validate({"model": "m", "family": "tgi"})
