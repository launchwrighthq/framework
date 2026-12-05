"""The worker count of a test run. The TS side gives the same numbers."""

from __future__ import annotations

import math
import os
import re
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path

from launchwright.kernel import LaunchwrightError

GIB = 1024**3
CAP = 16
RESERVED_MEMORY = 4 * GIB
MEMORY_PER_WORKER = 1.5 * GIB
_MEMORY_LINE = re.compile(r"(max|\d+) (max|\d+) (\d+) (\d+)")
_INACTIVE_FILE = re.compile(r"^inactive_file (\d+)$", re.MULTILINE)


@dataclass(frozen=True)
class WorkerReport:
    """The worker count and its inputs. ``cpus`` counts after the cgroup quota.

    ``memory`` is the lower of MemAvailable and the cgroup headroom in bytes. ``env`` and
    ``devbox`` are ``LW_TEST_WORKERS`` and ``DEVBOX_TOKENS``, or ``None`` when unset.
    """

    workers: int
    cpus: int
    memory: int
    cap: int
    env: int | None
    devbox: int | None


def _count(environ: Mapping[str, str], name: str) -> int | None:
    raw = environ.get(name)
    if raw is None or raw == "":
        return None
    if not raw.isdigit():
        raise LaunchwrightError(
            "testing.env",
            f"{name} must be a whole number of 0 or more, not {raw!r}. Fix or unset {name}.",
        )
    return int(raw)


def _quota(cpu_max: str) -> int | None:
    """The whole CPUs that the lowest quota of the ``cpu.max`` lines allows, or ``None``.

    The count is at least 1. The quota of a parent cgroup limits the process too.
    """
    lowest: float | None = None
    for line in cpu_max.splitlines():
        fields = line.split()
        if len(fields) != 2 or fields[0] == "max":
            continue
        cpus = int(fields[0]) / int(fields[1])
        if cpus > 0:
            lowest = cpus if lowest is None else min(lowest, cpus)
    return None if lowest is None else max(1, math.floor(lowest))


def cgroup_headroom(cgroup_memory: str) -> int | None:
    """The lowest memory headroom in bytes of the cgroup memory lines, or ``None``.

    Each line is ``<memory.high> <memory.max> <memory.current> <inactive_file>``. It gives the
    lower limit minus the used memory, with a floor of 0. The used memory is ``memory.current``
    minus ``inactive_file``, as ``docker stats`` counts it, because the kernel reclaims inactive
    page cache before it throttles. ``None`` means that no line sets a limit. A parent limit
    counts too.
    """
    lowest: int | None = None
    for line in cgroup_memory.splitlines():
        match = _MEMORY_LINE.fullmatch(line.strip())
        if match is None:
            raise LaunchwrightError(
                "testing.host",
                f"{line!r} is not a cgroup memory line. "
                "Set LW_TEST_WORKERS to choose the worker count.",
            )
        limits = [int(field) for field in match.group(1, 2) if field != "max"]
        if not limits:
            continue
        used = max(0, int(match.group(3)) - int(match.group(4)))
        headroom = max(0, min(limits) - used)
        lowest = headroom if lowest is None else min(lowest, headroom)
    return lowest


def _host_cpus() -> int:
    if hasattr(os, "sched_getaffinity"):
        return len(os.sched_getaffinity(0))
    return os.cpu_count() or 1


def _host_memory() -> int:
    meminfo = Path("/proc/meminfo")
    if meminfo.is_file():
        for line in meminfo.read_text().splitlines():
            if line.startswith("MemAvailable:"):
                return int(line.split()[1]) * 1024
    return os.sysconf("SC_PHYS_PAGES") * os.sysconf("SC_PAGE_SIZE")


def _cgroup_folders() -> list[Path]:
    """The cgroup v2 folders of this process and of each parent, the process cgroup first."""
    cgroup = Path("/proc/self/cgroup")
    if not cgroup.is_file():
        return []
    root = Path("/sys/fs/cgroup")
    for line in cgroup.read_text().splitlines():
        if line.startswith("0::"):
            folder = root / line[3:].lstrip("/")
            return [folder, *(p for p in folder.parents if p.is_relative_to(root))]
    return []


def _host_cpu_max() -> str:
    """The ``cpu.max`` files of the cgroup v2 of this process and of each parent, one per line."""
    files = [folder / "cpu.max" for folder in _cgroup_folders()]
    return "\n".join(file.read_text().strip() for file in files if file.is_file())


def _host_cgroup_memory() -> str:
    """The ``cgroup_memory`` lines of each cgroup level that has the memory files."""
    lines = []
    for folder in _cgroup_folders():
        names = ("memory.high", "memory.max", "memory.current", "memory.stat")
        files = [folder / name for name in names]
        if not all(file.is_file() for file in files):
            continue
        high, limit, current, stat = (file.read_text().strip() for file in files)
        inactive = _INACTIVE_FILE.search(stat)
        if inactive is None:
            raise LaunchwrightError(
                "testing.host",
                f"{files[3]} has no inactive_file line. "
                "Set LW_TEST_WORKERS to choose the worker count.",
            )
        lines.append(f"{high} {limit} {current} {inactive.group(1)}")
    return "\n".join(lines)


def worker_count(
    *,
    cpus: int | None = None,
    mem_available: int | None = None,
    cpu_max: str | None = None,
    cgroup_memory: str | None = None,
    environ: Mapping[str, str] | None = None,
) -> WorkerReport:
    """Count the workers. Each input that is ``None`` comes from the host or ``os.environ``.

    ``cgroup_memory`` holds one ``<memory.high> <memory.max> <memory.current> <inactive_file>``
    line per cgroup level, the process cgroup first. An empty string means no cgroup.
    """
    env = os.environ if environ is None else environ
    host_cpus = _host_cpus() if cpus is None else cpus
    quota = _quota(_host_cpu_max() if cpu_max is None else cpu_max)
    effective = host_cpus if quota is None else min(host_cpus, quota)
    headroom = cgroup_headroom(_host_cgroup_memory() if cgroup_memory is None else cgroup_memory)
    available = _host_memory() if mem_available is None else mem_available
    memory = available if headroom is None else min(available, headroom)
    override = _count(env, "LW_TEST_WORKERS")
    devbox = _count(env, "DEVBOX_TOKENS")
    limits = [effective - 1, math.floor((memory - RESERVED_MEMORY) / MEMORY_PER_WORKER), CAP]
    limits += [n for n in (override, devbox) if n is not None]
    return WorkerReport(
        workers=max(1, min(limits)),
        cpus=effective,
        memory=memory,
        cap=CAP,
        env=override,
        devbox=devbox,
    )
