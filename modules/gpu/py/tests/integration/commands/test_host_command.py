"""``CommandUpdate`` starts the update command of the agent with the code of the pool."""

from __future__ import annotations

import os
import signal
from collections.abc import Iterator
from pathlib import Path

import pytest
from launchwright.gpu.commands.host_command import CommandUpdate
from launchwright.kernel import LaunchwrightError

CODE = "ba9876543210"


@pytest.fixture
def update(tmp_path: Path) -> Iterator[CommandUpdate]:
    script = f'printf "%s" "$LW_TARGET_CODE" > {tmp_path / "taken"}'
    runner = CommandUpdate(["sh", "-c", script], {"PATH": os.environ["PATH"]})
    yield runner
    if runner.process is not None:
        runner.process.wait()


def test_runs_the_command_with_the_target_code(update: CommandUpdate, tmp_path: Path) -> None:
    update(CODE)
    assert update.process is not None
    assert update.process.wait() == 0
    assert (tmp_path / "taken").read_text(encoding="utf-8") == CODE


def test_refuses_a_command_that_does_not_start(tmp_path: Path) -> None:
    runner = CommandUpdate([str(tmp_path / "missing")], {})
    with pytest.raises(LaunchwrightError) as info:
        runner(CODE)
    assert info.value.code == "gpu.host.update"


def test_kills_an_update_that_runs_past_its_timeout() -> None:
    runner = CommandUpdate(
        ["sh", "-c", "while true; do :; done"], {"PATH": os.environ["PATH"]}, timeout=0.2
    )
    runner(CODE)
    assert runner.process is not None
    assert runner.process.wait() == -signal.SIGKILL
