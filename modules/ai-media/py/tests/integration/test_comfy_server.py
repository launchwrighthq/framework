import os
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


def test_start_runs_comfyui_in_its_folder_without_the_withheld_variables(
    binary: str, tmp_path: Path
) -> None:
    work = tmp_path / "work"
    work.mkdir()
    log_file = tmp_path / "logs" / "comfyui.log"
    names = ["LW_BROKER_TOKEN", "AWS_REGION", "COMFY_MODE"]
    shown = [part for name in names for part in ("--env", name)]
    comfy = ComfyServer(
        {
            **settings([binary, *shown]),
            "cwd": str(work),
            "env": {"COMFY_MODE": "gpu"},
            "withholdEnv": ["LW_BROKER_TOKEN", "AWS_*"],
            "logFile": str(log_file),
        },
        environ={**os.environ, "LW_BROKER_TOKEN": "synthetic-token", "AWS_REGION": "eu"},
    )
    with comfy:
        assert comfy.state == "ready"
    assert log_file.read_text().splitlines() == [
        f"cwd={work.resolve()}",
        "LW_BROKER_TOKEN is unset",
        "AWS_REGION is unset",
        "COMFY_MODE=gpu",
    ]


def test_start_appends_the_output_of_a_crashed_server_to_the_log_file(
    binary: str, tmp_path: Path
) -> None:
    log_file = tmp_path / "comfyui.log"
    log_file.write_text("an earlier run\n")
    comfy = ComfyServer({**settings([binary, "--crash"]), "logFile": str(log_file)})
    raises("ai-media.comfyui.exited", comfy.start)
    lines = log_file.read_text().splitlines()
    assert lines[0] == "an earlier run"
    assert lines[-1] == "RuntimeError: Found no NVIDIA driver on your system."


def test_start_in_a_missing_folder_raises_spawn(binary: str, tmp_path: Path) -> None:
    missing = str(tmp_path / "no-folder")
    comfy = ComfyServer({**settings([binary]), "cwd": missing})
    error = raises("ai-media.comfyui.spawn", comfy.start)
    assert error.context["cwd"] == missing
    assert comfy.state == "stopped"
