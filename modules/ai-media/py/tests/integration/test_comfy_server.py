import shutil
import socket
from pathlib import Path

import pytest
from launchwright.ai_media import ComfyServer
from launchwright.ai_media.testing import raises

STUB = Path(__file__).resolve().parents[1] / "support" / "bin" / "comfyui"


@pytest.fixture
def binary(tmp_path: Path) -> str:
    """A copy of the stub comfyui in tmp_path: the guard runs a stub there with no host binary."""
    return str(shutil.copy2(STUB, tmp_path / "comfyui"))


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def settings(command: list[str]) -> dict[str, object]:
    port = free_port()
    return {
        "command": [*command, "--listen", "127.0.0.1", "--port", str(port)],
        "port": port,
        "pollSeconds": 0.05,
        "startupTimeout": 60,
    }


def test_start_runs_comfyui_until_the_ready_path_answers_and_stop_ends_it(binary: str) -> None:
    with ComfyServer(settings([binary])) as comfy:
        process = comfy.process
        assert process is not None
        assert process.poll() is None
        assert comfy.ready()
    assert process.poll() is not None
    assert comfy.process is None


def test_start_reports_a_server_that_exits_before_it_is_ready(binary: str) -> None:
    comfy = ComfyServer(settings([binary, "--crash"]))
    error = raises("ai-media.comfyui.exited", comfy.start)
    assert error.context["exit_code"] == 3


def test_start_of_a_missing_command_raises_spawn(tmp_path: Path) -> None:
    missing = str(tmp_path / "no-comfyui")
    error = raises("ai-media.comfyui.spawn", ComfyServer(settings([missing])).start)
    assert error.context["binary"] == missing
