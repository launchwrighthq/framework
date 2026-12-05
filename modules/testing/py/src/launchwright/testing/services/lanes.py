"""The lane of a test run, the twin of ``lanes.mts``.

The lane is the lowest number from 0 that no other run of the checkout holds. The lock
``<checkout>/.lw/lanes/<n>.lock`` holds the pid of the run. ``LW_TEST_LANE`` gives the lane to
the workers, and the test database names of a lane from 1 differ from those of lane 0.
"""

from __future__ import annotations

import os
from collections.abc import Callable, MutableMapping
from dataclasses import dataclass
from pathlib import Path

from launchwright.kernel import LaunchwrightError


def pid_alive(pid: int) -> bool:
    """True while a process with this pid exists. A permission error counts as alive."""
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


@dataclass(frozen=True)
class Lane:
    """A lane that this run holds until ``release``. A second ``release`` does nothing."""

    number: int
    lock: Path

    def release(self) -> None:
        self.lock.unlink(missing_ok=True)


def lane_dir(checkout: Path) -> Path:
    """The folder of the lane locks of a checkout."""
    return checkout / ".lw" / "lanes"


def _create(path: Path, pid: int) -> bool:
    try:
        with path.open("x") as file:
            file.write(str(pid))
    except FileExistsError:
        return False
    except OSError as error:
        raise LaunchwrightError("testing.lane", f"Cannot create the lane lock {path}.") from error
    return True


_GONE = -1
_WRITING = 0


def _holder(path: Path) -> int:
    """The pid in the lock, ``_GONE`` when the file is gone, ``_WRITING`` while it is empty."""
    try:
        text = path.read_text()
    except FileNotFoundError:
        return _GONE
    except OSError as error:
        raise LaunchwrightError("testing.lane", f"Cannot read the lane lock {path}.") from error
    return int(text) if text.isdigit() and int(text) > 0 else _WRITING


def _try_lane(folder: Path, n: int, pid: int, alive: Callable[[int], bool]) -> bool:
    """Take lane ``n`` when it is free or its holder ended, as ``tryLane`` of ``lanes.mts`` does."""
    lock = folder / f"{n}.lock"
    if _create(lock, pid):
        return True
    first = _holder(lock)
    if first == _GONE:
        return _create(lock, pid)
    if first == _WRITING or alive(first):
        return False
    takeover = folder / f"{n}.takeover"
    if not _create(takeover, pid):
        return False
    try:
        again = _holder(lock)
        if again == _WRITING or (again != _GONE and alive(again)):
            return False
        lock.unlink(missing_ok=True)
        return _create(lock, pid)
    finally:
        takeover.unlink(missing_ok=True)


def take_lane(
    folder: Path, *, pid: int | None = None, alive: Callable[[int], bool] = pid_alive
) -> Lane:
    """Take the lowest free lane of the checkout whose lock folder is ``folder``."""
    holder = os.getpid() if pid is None else pid
    folder.mkdir(parents=True, exist_ok=True)
    n = 0
    while not _try_lane(folder, n, holder, alive):
        n += 1
    return Lane(n, folder / f"{n}.lock")


def _checkout(environ: MutableMapping[str, str], cwd: Path) -> Path:
    if environ.get("LW_TEST_CHECKOUT"):
        return Path(environ["LW_TEST_CHECKOUT"])
    start = cwd.resolve()
    return next((f for f in (start, *start.parents) if (f / ".git").exists()), start)


def runner_lane(environ: MutableMapping[str, str], cwd: Path) -> Lane | None:
    """The lane of a pytest run that ``lw test`` did not start, such as a devbox step.

    With ``LW_TEST_LANE`` unset, take a lane of the checkout (``LW_TEST_CHECKOUT``, else the
    nearest folder with ``.git``) and set ``LW_TEST_LANE`` for the workers. Give None when the
    variable is set. The caller releases the lane when the run ends.
    """
    if environ.get("LW_TEST_LANE"):
        return None
    lane = take_lane(lane_dir(_checkout(environ, cwd)))
    environ["LW_TEST_LANE"] = str(lane.number)
    return lane
