"""Runs a trainer command as a child process: log file, line callback, timeout, stop.

The child gets a new process group, so a stop reaches the trainer and every process that it
started. On Linux the child also gets SIGTERM when the caller dies with no cleanup. Its
environment holds only the names of ``inherit_env`` plus ``env`` from the driver config. So a
database URL or a store key of the worker never reaches the trainer.
"""

from __future__ import annotations

import ctypes
import os
import re
import shlex
import shutil
import signal
import subprocess
import sys
import threading
from collections import deque
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

from launchwright.kernel import LaunchwrightError
from pydantic import BaseModel, ConfigDict, Field, field_validator
from pydantic.alias_generators import to_camel

#: The environment names that a trainer gets from the worker by default.
DEFAULT_INHERIT_ENV = (
    "PATH",
    "HOME",
    "LANG",
    "LC_ALL",
    "TMPDIR",
    "CUDA_VISIBLE_DEVICES",
    "CUDA_HOME",
    "LD_LIBRARY_PATH",
    "HF_HOME",
    "HF_HUB_OFFLINE",
    "TORCH_HOME",
    "PYTORCH_CUDA_ALLOC_CONF",
)
#: The log lines that a failure keeps in its context.
TAIL_LINES = 20
_SPLIT = re.compile(rb"[\r\n]")
#: The prctl option of linux/prctl.h that sets the signal a child gets when its parent dies.
_PR_SET_PDEATHSIG = 1


class TrainerConfig(BaseModel):
    """The config of a command trainer. Keys are camelCase, as in the TS config.

    ``command`` is the argv prefix, for example ``["python", "run.py"]``. Its first item is a
    path or a name on ``PATH``. ``cwd`` is the trainer checkout. ``env`` values can be secrets
    (an ``HF_TOKEN``), so no log line and no error holds them.
    """

    model_config = ConfigDict(
        alias_generator=to_camel, populate_by_name=True, extra="forbid", frozen=True
    )

    command: tuple[str, ...]
    cwd: str | None = None
    timeout_seconds: float = Field(default=4 * 3600, gt=0)
    stop_grace_seconds: float = Field(default=30, ge=0)
    env: dict[str, str] = Field(default_factory=dict)
    inherit_env: tuple[str, ...] = DEFAULT_INHERIT_ENV

    @field_validator("command")
    @classmethod
    def _found(cls, value: tuple[str, ...]) -> tuple[str, ...]:
        if not value or not value[0]:
            raise ValueError("command needs at least the program")
        found = shutil.which(value[0])
        if found is None:
            raise ValueError(
                f"no executable '{value[0]}'; install the trainer or set the full path"
            )
        return (found, *value[1:])

    @field_validator("cwd")
    @classmethod
    def _folder(cls, value: str | None) -> str | None:
        if value is not None and not Path(value).is_dir():
            raise ValueError(f"cwd '{value}' is not a folder")
        return value


def trainer_env(config: TrainerConfig) -> dict[str, str]:
    """The environment of the child: the inherited names that the worker has, then ``env``."""
    inherited = {name: os.environ[name] for name in config.inherit_env if name in os.environ}
    return {**inherited, **config.env}


def stop(proc: subprocess.Popen[Any], grace: float) -> None:
    """SIGTERM to the process group, then SIGKILL after ``grace`` seconds."""
    for sig, wait in ((signal.SIGTERM, grace), (signal.SIGKILL, 10.0)):
        try:
            os.killpg(proc.pid, sig)
        except ProcessLookupError:
            return
        try:
            proc.wait(timeout=wait)
            return
        except subprocess.TimeoutExpired:
            continue


def _die_with_parent() -> Callable[[], None] | None:
    """A ``preexec_fn`` that gives the child SIGTERM when the caller dies, or None off Linux.

    The kernel sends the signal when the thread that started the child ends. ``run_command``
    waits on that thread, so the thread ends only with the run or with the process. The
    function calls only prctl and getppid, so it takes no lock between fork and exec.
    """
    if sys.platform != "linux":
        return None
    prctl = ctypes.CDLL(None, use_errno=True).prctl
    parent = os.getpid()

    def arm() -> None:
        if prctl(_PR_SET_PDEATHSIG, int(signal.SIGTERM)) != 0:
            raise OSError(ctypes.get_errno(), "prctl(PR_SET_PDEATHSIG) failed")
        if os.getppid() != parent:
            os._exit(1)  # the caller died before prctl, so no signal comes

    return arm


def run_command(
    argv: Sequence[str],
    *,
    trainer: str,
    config: TrainerConfig,
    log_path: Path,
    on_line: Callable[[str], None],
    cwd: str | None = None,
) -> None:
    """Run one trainer command to its end.

    Each line of stdout and stderr goes to ``log_path`` and to ``on_line``. A carriage return
    ends a line too, so each tqdm reading is a line. An exception in ``on_line`` stops the
    trainer, and ``run_command`` raises it again: a progress callback can cancel a run.

    Raise ``lora.trainer.start``, ``lora.trainer.timeout`` or ``lora.trainer.failed``.
    """
    log_path.parent.mkdir(parents=True, exist_ok=True)
    tail: deque[str] = deque(maxlen=TAIL_LINES)
    failure: list[BaseException] = []
    context = {"trainer": trainer, "program": Path(argv[0]).name, "log": str(log_path)}
    with log_path.open("ab") as log:
        log.write(f"$ {shlex.join(argv)}\n".encode())
        log.flush()
        try:
            proc = subprocess.Popen(
                list(argv),
                cwd=cwd or config.cwd,
                env=trainer_env(config),
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                start_new_session=True,
                preexec_fn=_die_with_parent(),
            )
        except OSError as error:
            raise LaunchwrightError(
                "lora.trainer.start",
                f"trainer '{trainer}' did not start: {error.strerror or error}",
                context=context,
            ) from error

        def line(raw: bytes) -> None:
            if not raw.strip():
                return
            text = raw.decode("utf-8", "replace")
            tail.append(text)
            if failure:
                return
            try:
                on_line(text)
            except BaseException as error:  # noqa: BLE001 - re-raised after the trainer stops
                failure.append(error)
                stop(proc, config.stop_grace_seconds)

        def pump() -> None:
            stream = proc.stdout
            if stream is None:
                return
            pending = b""
            while chunk := os.read(stream.fileno(), 65536):
                log.write(chunk)
                parts = _SPLIT.split(pending + chunk)
                pending = parts.pop()
                for part in parts:
                    line(part)
            line(pending)
            log.flush()

        reader = threading.Thread(target=pump, name=f"lora-{trainer}-log", daemon=True)
        reader.start()
        try:
            code = proc.wait(timeout=config.timeout_seconds)
        except subprocess.TimeoutExpired as error:
            stop(proc, config.stop_grace_seconds)
            reader.join(timeout=10)
            raise LaunchwrightError(
                "lora.trainer.timeout",
                f"trainer '{trainer}' ran past {config.timeout_seconds:g} s and was stopped",
                context={**context, "tail": list(tail)},
            ) from error
        except BaseException:
            stop(proc, config.stop_grace_seconds)
            reader.join(timeout=10)
            raise
        reader.join()
        if proc.stdout is not None:
            proc.stdout.close()
    if failure:
        raise failure[0]
    if code != 0:
        raise LaunchwrightError(
            "lora.trainer.failed",
            f"trainer '{trainer}' exited with code {code}; see {log_path}",
            context={**context, "exit_code": code, "tail": list(tail)},
        )
