import subprocess
from collections.abc import Sequence

import httpx
import respx
from launchwright.ai_media import ComfyServer
from launchwright.ai_media.testing import raises

SETTINGS = {
    "command": ["python", "main.py", "--listen", "0.0.0.0", "--port", "8190"],
    "host": "0.0.0.0",
    "port": 8190,
    "pollSeconds": 1,
    "startupTimeout": 5,
}
READY_URL = "http://127.0.0.1:8190/system_stats"


class FakeProcess:
    """Stands in for ``subprocess.Popen``. ``exit_code`` is what ``poll`` gives."""

    def __init__(self, exit_code: int | None = None) -> None:
        self.exit_code = exit_code
        self.signals: list[str] = []

    def poll(self) -> int | None:
        return self.exit_code

    def terminate(self) -> None:
        self.signals.append("TERM")

    def kill(self) -> None:
        self.signals.append("KILL")

    def wait(self, timeout: float | None = None) -> int:
        if self.exit_code is None and timeout is not None:
            self.exit_code = -15
        return self.exit_code if self.exit_code is not None else -15


class Clock:
    def __init__(self) -> None:
        self.now = 0.0

    def sleep(self, seconds: float) -> None:
        self.now += seconds


def server(process: FakeProcess, clock: Clock) -> tuple[ComfyServer, list[Sequence[str]]]:
    spawned: list[Sequence[str]] = []

    def spawn(command: Sequence[str]) -> FakeProcess:
        spawned.append(command)
        return process

    comfy = ComfyServer(SETTINGS, spawn=spawn, sleep=clock.sleep, clock=lambda: clock.now)
    return comfy, spawned


def test_start_spawns_the_command_and_waits_for_the_ready_path() -> None:
    clock = Clock()
    comfy, spawned = server(FakeProcess(), clock)
    with respx.mock(assert_all_mocked=True) as router:
        route = router.get(READY_URL).mock(
            side_effect=[httpx.ConnectError("refused"), httpx.Response(200, json={})]
        )
        comfy.start()
    assert spawned == [SETTINGS["command"]]
    assert route.call_count == 2
    assert clock.now == SETTINGS["pollSeconds"]
    assert comfy.base_url == "http://127.0.0.1:8190"


def test_start_raises_exited_when_the_server_stops_before_it_is_ready() -> None:
    comfy, _ = server(FakeProcess(exit_code=2), Clock())
    with respx.mock(assert_all_mocked=True) as router:
        router.get(READY_URL).mock(side_effect=httpx.ConnectError("refused"))
        error = raises("ai-media.comfyui.exited", comfy.start)
    assert error.context["exit_code"] == 2
    assert comfy.process is None


def test_start_times_out_and_stops_the_process() -> None:
    process = FakeProcess()
    comfy, _ = server(process, Clock())
    with respx.mock(assert_all_mocked=True) as router:
        router.get(READY_URL).mock(return_value=httpx.Response(503))
        raises("ai-media.comfyui.start_timeout", comfy.start)
    assert process.signals == ["TERM"]
    assert comfy.process is None


def test_stop_ends_a_started_server() -> None:
    process = FakeProcess()
    comfy, _ = server(process, Clock())
    with respx.mock(assert_all_mocked=True) as router:
        router.get(READY_URL).mock(return_value=httpx.Response(200, json={}))
        with comfy:
            assert comfy.process is process
    assert process.signals == ["TERM"]
    assert comfy.process is None


def test_stop_kills_a_server_that_ignores_the_term_signal() -> None:
    class Hangs(FakeProcess):
        def wait(self, timeout: float | None = None) -> int:
            if timeout is not None:
                raise subprocess.TimeoutExpired("comfyui", timeout)
            return -9

    process = Hangs()
    comfy, _ = server(process, Clock())
    with respx.mock(assert_all_mocked=True) as router:
        router.get(READY_URL).mock(return_value=httpx.Response(200, json={}))
        comfy.start()
    comfy.stop(grace=1)
    assert process.signals == ["TERM", "KILL"]
