"""The VRAM of the host for each beat: total and free MiB, summed over every GPU of the host.

``nvidia-smi`` answers first. It can exit 0 with prose on a failure, so the agent parses its
output and an unreadable row is no reading. Without ``nvidia-smi`` (WSL, a container without the
driver tools), ``torch.cuda.mem_get_info`` answers in a child interpreter, so the agent never
opens a CUDA context of its own. The torch reading stays for ``ttl`` seconds, because a torch
import takes seconds. A host where torch sees no GPU stops asking.
"""

from __future__ import annotations

import logging
import subprocess
import sys
import time
from collections.abc import Callable
from dataclasses import dataclass, field

log = logging.getLogger("launchwright.gpu.agent")

TIMEOUT_SECONDS = 10
TORCH_TTL_SECONDS = 60.0
MIB = 1 << 20
NVIDIA_SMI = ["nvidia-smi", "--query-gpu=memory.total,memory.free", "--format=csv,noheader,nounits"]
TORCH_PROBE = (
    "import torch\n"
    "if not torch.cuda.is_available(): raise SystemExit(3)\n"
    "rows = [torch.cuda.mem_get_info(i) for i in range(torch.cuda.device_count())]\n"
    "print(sum(row[1] for row in rows), sum(row[0] for row in rows))\n"
)


@dataclass(frozen=True)
class VramReading:
    """Total and free MiB. None for a value that no tool gave."""

    total_mb: int | None = None
    free_mb: int | None = None


NO_READING = VramReading()

type Run = Callable[[list[str]], subprocess.CompletedProcess[str]]


def run_tool(
    argv: list[str], timeout: float = TIMEOUT_SECONDS
) -> subprocess.CompletedProcess[str]:
    return subprocess.run(argv, capture_output=True, text=True, timeout=timeout, check=True)


def parse_nvidia_smi(text: str) -> VramReading:
    """The sum of the ``memory.total,memory.free`` rows of ``nvidia-smi``, one row per GPU.

    One unreadable row makes no reading: a partial sum would report a smaller host.
    """
    total = free = 0
    lines = [line for line in text.splitlines() if line.strip()]
    for line in lines:
        parts = [part.strip() for part in line.split(",")]
        if len(parts) != 2 or not all(part.isdigit() for part in parts):
            return NO_READING
        total, free = total + int(parts[0]), free + int(parts[1])
    return VramReading(total, free) if lines else NO_READING


def nvidia_vram(run: Run = run_tool) -> VramReading:
    try:
        out = run(NVIDIA_SMI)
    except (OSError, subprocess.SubprocessError) as error:
        log.debug("vram: nvidia-smi gave no reading", extra={"error": type(error).__name__})
        return NO_READING
    return parse_nvidia_smi(out.stdout)


def torch_vram(run: Run = run_tool, python: str = sys.executable) -> VramReading | None:
    """The reading of torch in a child, or None when torch sees no GPU or fails."""
    try:
        out = run([python, "-c", TORCH_PROBE])
        total, free = (int(part) for part in out.stdout.split())
    except (OSError, subprocess.SubprocessError, ValueError) as error:
        log.debug("vram: torch gave no reading", extra={"error": type(error).__name__})
        return None
    return VramReading(total // MIB, free // MIB)


@dataclass
class VramReader:
    """The reader of the beat: ``nvidia-smi``, else torch, cached for ``ttl`` seconds."""

    run: Run = run_tool
    python: str = sys.executable
    clock: Callable[[], float] = time.monotonic
    ttl: float = TORCH_TTL_SECONDS
    _cached: VramReading = NO_READING
    _cached_at: float = field(default=float("-inf"))
    _torch_absent: bool = False

    def __call__(self) -> VramReading:
        reading = nvidia_vram(self.run)
        if reading != NO_READING or self._torch_absent:
            return reading
        if self.clock() - self._cached_at < self.ttl:
            return self._cached
        found = torch_vram(self.run, self.python)
        if found is None:
            log.info("vram: no tool reports a GPU; the beats carry no VRAM")
            self._torch_absent = True
            return NO_READING
        self._cached, self._cached_at = found, self.clock()
        return found
