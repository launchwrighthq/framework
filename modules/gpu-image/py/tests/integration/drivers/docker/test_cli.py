"""The cli docker driver on a stub docker binary in a real process."""

import os
import stat
from pathlib import Path

import pytest
from launchwright.gpu_image import (
    CliDockerClient,
    ImageFile,
    ProcessRunner,
    RunResult,
)
from launchwright.gpu_image.testing import saved_image
from launchwright.kernel import LaunchwrightError

REF = "registry.invalid/acme/app-gpu:img-0123456789ab-ba9876543210"


def _stub(tmp_path: Path, body: str) -> str:
    """An executable ``docker-stub`` script, the binary that module.toml [testing] lists."""
    script = tmp_path / "docker-stub"
    script.write_text(f"#!/bin/sh\n{body}\n", encoding="utf-8")
    script.chmod(script.stat().st_mode | stat.S_IXUSR)
    return str(script)


def test_process_runner_runs_a_stub_binary(tmp_path: Path) -> None:
    binary = _stub(tmp_path, 'echo "$@"; echo oops >&2; exit 3')
    result = ProcessRunner().run([binary, "image", "ls"])
    assert result == RunResult(3, b"image ls\n", b"oops\n")
    client = CliDockerClient({"binary": binary}, runner=ProcessRunner())
    with pytest.raises(LaunchwrightError) as info:
        client.pull(REF)
    assert info.value.code == "gpu-image.docker.failed"
    assert "oops" in info.value.message


def test_process_runner_streams_a_save(tmp_path: Path) -> None:
    saved = tmp_path / "saved.tar"
    saved.write_bytes(saved_image([ImageFile("l1", "etc/x", 4)]))
    binary = _stub(tmp_path, f'cat "{saved}"')
    found = list(CliDockerClient({"binary": binary}).files(REF))
    assert [(row.path, row.size) for row in found] == [("etc/x", 4)]
    missing = _stub(tmp_path, 'echo "Error response from daemon: No such image: $3" >&2; exit 1')
    with pytest.raises(LaunchwrightError) as info:
        list(CliDockerClient({"binary": missing}).files(REF))
    assert info.value.code == "gpu-image.docker.not_found"


def test_a_missing_binary_raises_docker_missing(tmp_path: Path) -> None:
    client = CliDockerClient({"binary": os.fspath(tmp_path / "docker-stub")})
    with pytest.raises(LaunchwrightError) as info:
        client.pull(REF)
    assert info.value.code == "gpu-image.docker.missing"


def test_process_runner_gives_the_env_and_the_stdin(tmp_path: Path) -> None:
    binary = _stub(tmp_path, 'read -r line; printf "%s|%s" "$DOCKER_HOST" "$line"')
    result = ProcessRunner().run(
        [binary, "login"], env={"DOCKER_HOST": "ssh://deploy@192.0.2.10"}, stdin=b"from stdin"
    )
    assert result == RunResult(0, b"ssh://deploy@192.0.2.10|from stdin", b"")


def test_process_runner_stops_a_call_at_its_timeout(tmp_path: Path) -> None:
    binary = _stub(tmp_path, "while true; do :; done")
    with pytest.raises(LaunchwrightError) as info:
        ProcessRunner().run([binary, "ps"], timeout=0.2)
    assert info.value.code == "gpu-image.docker.timeout"


def test_process_runner_stops_a_stuck_stream_at_its_timeout(tmp_path: Path) -> None:
    binary = _stub(tmp_path, "while true; do :; done")
    runner = ProcessRunner(stream_timeout=0.2)
    with pytest.raises(LaunchwrightError) as info:
        list(CliDockerClient({"binary": binary}, runner=runner).files(REF))
    assert info.value.code == "gpu-image.docker.timeout"
