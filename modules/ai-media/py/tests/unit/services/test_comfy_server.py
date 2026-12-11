import stat
import subprocess
import threading
from collections.abc import Iterator, Sequence
from pathlib import Path
from typing import Any

import httpx
import pytest
import respx
from launchwright.ai_media import ComfyServer
from launchwright.ai_media.testing import raises
from launchwright.kernel import LaunchwrightError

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

    def spawn(command: Sequence[str], **options: Any) -> FakeProcess:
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


class Probe:
    """The answer of the ready path. A test sets ``status``."""

    def __init__(self) -> None:
        self.status = 200

    def __call__(self, request: httpx.Request) -> httpx.Response:
        return httpx.Response(self.status, json={})


@pytest.fixture
def probe() -> Iterator[Probe]:
    answer = Probe()
    with respx.mock(assert_all_mocked=True) as router:
        router.get(READY_URL).mock(side_effect=answer)
        yield answer


class Supervised:
    """A server whose spawn gives a new ``FakeProcess`` per start and keeps what it got."""

    def __init__(self, clock: Clock, **settings: Any) -> None:
        self.processes: list[FakeProcess] = []
        self.options: list[dict[str, Any]] = []
        self.next_process: FakeProcess | None = None
        self.comfy = ComfyServer(
            {**SETTINGS, **settings},
            spawn=self._spawn,
            sleep=clock.sleep,
            clock=lambda: clock.now,
            environ={
                "PATH": "/usr/bin",
                "LW_BROKER_TOKEN": "synthetic-broker-token",
                "AWS_REGION": "eu-central-1",
                "AWS_SECRET_ACCESS_KEY": "synthetic-secret",
            },
        )

    def _spawn(self, command: Sequence[str], **options: Any) -> FakeProcess:
        process, self.next_process = self.next_process or FakeProcess(), None
        self.processes.append(process)
        self.options.append(options)
        return process

    def crash(self, exit_code: int = 1) -> None:
        self.processes[-1].exit_code = exit_code


RESTART = {"maxRestarts": 2, "backoffSeconds": 5, "backoffMaxSeconds": 8, "stableSeconds": 60}


def test_start_keeps_the_broker_token_and_the_cloud_keys_from_the_child(probe: Probe) -> None:
    run = Supervised(Clock())
    run.comfy.start()
    assert run.options == [{"env": {"PATH": "/usr/bin"}}]
    assert run.comfy.state == "ready"


def test_start_gives_the_child_every_variable_with_a_star_pass_list(probe: Probe) -> None:
    run = Supervised(Clock(), passEnv=["*"], withholdEnv=["LW_BROKER_TOKEN"])
    run.comfy.start()
    assert run.options == [
        {
            "env": {
                "PATH": "/usr/bin",
                "AWS_REGION": "eu-central-1",
                "AWS_SECRET_ACCESS_KEY": "synthetic-secret",
            }
        }
    ]


def test_start_gives_the_child_the_environment_without_the_withheld_names(probe: Probe) -> None:
    run = Supervised(Clock(), withholdEnv=["LW_BROKER_TOKEN", "AWS_*"], env={"COMFY_MODE": "gpu"})
    run.comfy.start()
    assert run.options == [{"env": {"PATH": "/usr/bin", "COMFY_MODE": "gpu"}}]


def test_start_gives_the_spawn_the_working_folder_and_the_log_file(
    probe: Probe, tmp_path: Path
) -> None:
    log_file = tmp_path / "logs" / "comfyui.log"
    run = Supervised(Clock(), cwd=str(tmp_path), logFile=str(log_file))
    run.comfy.start()
    output = run.options[0]["log"]
    assert run.options[0]["cwd"] == str(tmp_path)
    assert (output.name, output.mode) == (str(log_file), "ab")
    run.comfy.stop()
    assert output.closed


def test_start_opens_the_log_file_for_its_owner_only(probe: Probe, tmp_path: Path) -> None:
    log_file = tmp_path / "comfyui.log"
    log_file.write_bytes(b"old\n")
    log_file.chmod(0o644)
    run = Supervised(Clock(), logFile=str(log_file))
    run.comfy.start()
    run.comfy.stop()
    assert stat.S_IMODE(log_file.stat().st_mode) == 0o600


def test_check_restarts_an_exited_server_after_the_backoff(probe: Probe) -> None:
    clock = Clock()
    run = Supervised(clock, restart=RESTART)
    run.comfy.start()
    run.crash()
    assert run.comfy.check() == "down"
    clock.now = RESTART["backoffSeconds"] - 1
    assert run.comfy.check() == "down"
    assert len(run.processes) == 1
    clock.now = RESTART["backoffSeconds"]
    assert run.comfy.check() == "starting"
    assert len(run.processes) == 2
    assert run.comfy.check() == "ready"
    assert run.comfy.restarts == 1


def test_check_doubles_the_backoff_up_to_its_limit(probe: Probe) -> None:
    clock = Clock()
    run = Supervised(clock, restart=RESTART)
    run.comfy.start()
    run.crash()
    run.comfy.check()
    clock.now = RESTART["backoffSeconds"]
    run.comfy.check()
    run.crash()
    assert run.comfy.check() == "down"
    # The second wait is 10 s by the doubling, and backoffMaxSeconds bounds it.
    clock.now += RESTART["backoffMaxSeconds"] - 1
    assert run.comfy.check() == "down"
    clock.now += 1
    assert run.comfy.check() == "starting"
    assert len(run.processes) == 3


def test_check_marks_the_server_failed_after_max_restarts(probe: Probe) -> None:
    clock = Clock()
    run = Supervised(clock, restart={**RESTART, "maxRestarts": 1})
    run.comfy.start()
    run.crash()
    run.comfy.check()
    clock.now = RESTART["backoffSeconds"]
    run.comfy.check()
    run.crash()
    assert run.comfy.check() == "failed"
    clock.now += 1000
    assert run.comfy.check() == "failed"
    assert len(run.processes) == 2


def test_check_restarts_nothing_with_the_default_restart_settings(probe: Probe) -> None:
    clock = Clock()
    run = Supervised(clock)
    run.comfy.start()
    run.crash()
    assert run.comfy.check() == "failed"
    clock.now += 1000
    assert run.comfy.check() == "failed"
    assert len(run.processes) == 1


def test_check_ends_and_restarts_a_server_whose_ready_probe_fails(probe: Probe) -> None:
    clock = Clock()
    run = Supervised(clock, restart={**RESTART, "backoffSeconds": 0})
    run.comfy.start()
    probe.status = 503
    assert run.comfy.check() == "starting"
    assert run.processes[0].signals == ["TERM"]
    assert len(run.processes) == 2


def test_check_marks_a_restarted_server_down_after_the_startup_timeout(probe: Probe) -> None:
    clock = Clock()
    run = Supervised(clock, restart={**RESTART, "backoffSeconds": 0})
    run.comfy.start()
    probe.status = 503
    run.comfy.check()
    clock.now += SETTINGS["startupTimeout"] - 1
    assert run.comfy.check() == "starting"
    clock.now += 1
    run.comfy.check()
    assert run.comfy.restarts == 2
    assert run.processes[1].signals == ["TERM"]


def test_check_starts_the_restart_count_again_after_a_stable_run(probe: Probe) -> None:
    clock = Clock()
    run = Supervised(clock, restart={**RESTART, "maxRestarts": 1, "backoffSeconds": 0})
    run.comfy.start()
    run.crash()
    assert run.comfy.check() == "starting"
    assert run.comfy.check() == "ready"
    clock.now += RESTART["stableSeconds"]
    run.comfy.check()
    assert run.comfy.restarts == 0
    run.crash()
    assert run.comfy.check() == "starting"


def test_require_raises_unavailable_unless_the_server_is_ready(probe: Probe) -> None:
    run = Supervised(Clock())
    assert raises("ai-media.comfyui.unavailable", run.comfy.require).context["state"] == "stopped"
    run.comfy.start()
    run.comfy.require()
    run.crash()
    run.comfy.check()
    error = raises("ai-media.comfyui.unavailable", run.comfy.require)
    assert (error.context["state"], error.context["retryable"]) == ("failed", True)


def test_start_runs_a_failed_server_again(probe: Probe) -> None:
    run = Supervised(Clock())
    run.comfy.start()
    run.crash()
    run.comfy.check()
    run.comfy.start()
    assert (run.comfy.state, run.comfy.restarts, len(run.processes)) == ("ready", 0, 2)


def test_the_watch_thread_restarts_an_exited_server(probe: Probe) -> None:
    class Seen(FakeProcess):
        """Sets ``exited`` when a poll gives the exit code."""

        def __init__(self) -> None:
            super().__init__()
            self.exited = threading.Event()

        def poll(self) -> int | None:
            if self.exit_code is not None:
                self.exited.set()
            return self.exit_code

    run = Supervised(
        Clock(), watchSeconds=0.001, restart={**RESTART, "maxRestarts": 1, "backoffSeconds": 0}
    )
    first = run.next_process = Seen()
    run.comfy.start()
    first.exit_code = 1
    assert first.exited.wait(30)
    run.comfy.stop()
    assert len(run.processes) == 2
    assert run.comfy.state == "stopped"


class EntryLock:
    """The lock of a server. It sets ``attempted`` when the thread named ``starter`` asks for it."""

    def __init__(self, attempted: threading.Event) -> None:
        self._lock = threading.RLock()
        self._attempted = attempted

    def __enter__(self) -> None:
        if threading.current_thread().name == "starter":
            self._attempted.set()
        self._lock.acquire()

    def __exit__(self, *exc: object) -> None:
        self._lock.release()


def test_start_spawns_no_second_server_while_a_check_restarts_it(probe: Probe) -> None:
    clock = Clock()
    entered, release, seen = threading.Event(), threading.Event(), threading.Event()
    spawned: list[FakeProcess] = []

    def spawn(command: Sequence[str], **options: Any) -> FakeProcess:
        spawned.append(FakeProcess())
        if len(spawned) == 2:
            entered.set()
            release.wait(30)
        elif len(spawned) == 3:
            seen.set()
        return spawned[-1]

    comfy = ComfyServer(
        {**SETTINGS, "restart": RESTART}, spawn=spawn, sleep=clock.sleep, clock=lambda: clock.now
    )
    comfy._lock = EntryLock(seen)  # type: ignore[assignment]
    comfy.start()
    spawned[0].exit_code = 1
    assert comfy.check() == "down"
    clock.now = RESTART["backoffSeconds"]
    errors: list[str] = []

    def start() -> None:
        try:
            comfy.start()
        except LaunchwrightError as e:
            errors.append(e.code)

    checker = threading.Thread(target=comfy.check)
    checker.start()
    assert entered.wait(30)
    starter = threading.Thread(target=start, name="starter")
    starter.start()
    assert seen.wait(30)
    release.set()
    checker.join()
    starter.join()
    assert (len(spawned), errors) == (2, ["ai-media.comfyui.running"])
