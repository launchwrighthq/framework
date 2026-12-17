"""run_command on a real child process: the trainer ends when its caller ends."""

from __future__ import annotations

import contextlib
import os
import select
import signal
import subprocess
import sys
from collections.abc import Iterator
from pathlib import Path
from types import FrameType

import pytest
from launchwright.lora.services.runner import TrainerConfig, run_command

#: A trainer that prints its pid, then waits far longer than a test.
TRAINER = [sys.executable, "-c", "import os, time; print(os.getpid(), flush=True); time.sleep(120)"]

#: A caller process that runs the trainer and prints each trainer line.
CALLER = """
import sys
from pathlib import Path
from launchwright.lora.services.runner import TrainerConfig, run_command
run_command(
    sys.argv[2:],
    trainer="stub",
    config=TrainerConfig(command=(sys.executable,)),
    log_path=Path(sys.argv[1]),
    on_line=lambda text: print(text, flush=True),
)
"""

#: The seconds that a killed caller gives its trainer to end. A pass takes milliseconds.
END_SECONDS = 30


class Interrupted(BaseException):
    """What a signal handler of the caller raises, as SIGINT raises KeyboardInterrupt."""


@pytest.fixture
def pids() -> Iterator[list[int]]:
    """The pids that the test started. Teardown kills each one that a failed test left."""
    started: list[int] = []
    yield started
    for pid in started:
        with contextlib.suppress(ProcessLookupError):
            os.kill(pid, signal.SIGKILL)


@pytest.fixture
def interrupt_on_usr1() -> Iterator[None]:
    def raise_interrupted(signum: int, frame: FrameType | None) -> None:
        raise Interrupted

    previous = signal.signal(signal.SIGUSR1, raise_interrupted)
    yield
    signal.signal(signal.SIGUSR1, previous)


@pytest.mark.usefixtures("interrupt_on_usr1")
def test_stops_the_trainer_when_the_wait_raises(tmp_path: Path, pids: list[int]) -> None:
    # The first trainer line comes after Popen returns, so SIGUSR1 lands in proc.wait.
    def on_line(text: str) -> None:
        pids.append(int(text))
        os.kill(os.getpid(), signal.SIGUSR1)

    config = TrainerConfig(command=(sys.executable,), stop_grace_seconds=5)
    with pytest.raises(Interrupted):
        run_command(
            TRAINER, trainer="stub", config=config, log_path=tmp_path / "train.log", on_line=on_line
        )
    with pytest.raises(ProcessLookupError):
        os.kill(pids[0], 0)


def test_ends_the_trainer_when_its_caller_is_killed(tmp_path: Path, pids: list[int]) -> None:
    caller = subprocess.Popen(
        [sys.executable, "-c", CALLER, str(tmp_path / "train.log"), *TRAINER],
        stdout=subprocess.PIPE,
        text=True,
    )
    pids.append(caller.pid)
    assert caller.stdout is not None
    trainer = int(caller.stdout.readline())
    pids.append(trainer)
    pidfd = os.pidfd_open(trainer)
    try:
        caller.kill()
        caller.wait()
        ended, _, _ = select.select([pidfd], [], [], END_SECONDS)
    finally:
        os.close(pidfd)
        caller.stdout.close()
    assert ended == [pidfd]
