"""The run seed, file order and in-file shuffle."""

from __future__ import annotations

import json
import random
from collections.abc import Callable, Mapping, Sequence
from pathlib import Path

from launchwright.kernel import LaunchwrightError

_run_seed: int | None = None


def resolve_seed(raw: str | None) -> int:
    """The seed from ``LW_TEST_SEED``, or a new random one."""
    if raw is None or raw == "":
        return random.SystemRandom().randrange(2**31)
    if not raw.isdigit():
        raise LaunchwrightError("testing.env", f"LW_TEST_SEED must be a whole number, not {raw!r}.")
    return int(raw)


def set_run_seed(seed: int) -> None:
    global _run_seed
    _run_seed = seed


def run_seed() -> int:
    if _run_seed is None:
        raise LaunchwrightError(
            "testing.env", "No run seed: seeded_random() without a seed runs only inside pytest."
        )
    return _run_seed


def seeded_random(seed: int | None = None) -> random.Random:
    """A ``random.Random`` with ``seed``, or with the run seed."""
    return random.Random(run_seed() if seed is None else seed)


def load_durations(file: Path, root: Path) -> dict[str, float]:
    """Read ``{"files": [{"path", "durationMs"}]}``. The keys are paths relative to ``root``."""
    try:
        durations: dict[str, float] = {}
        for row in json.loads(file.read_text())["files"]:
            path = Path(row["path"])
            key = path.relative_to(root) if path.is_absolute() else path
            durations[key.as_posix()] = float(row["durationMs"])
        return durations
    except (OSError, ValueError, KeyError, TypeError) as error:
        raise LaunchwrightError(
            "testing.env",
            f"LW_TEST_DURATIONS names {file}, which is not a file of the form "
            f'{{"files": [{{"path": ..., "durationMs": ...}}]}}: {error}',
        ) from error


def order_items[T](
    items: Sequence[T],
    *,
    file_of: Callable[[T], str],
    shuffled: Callable[[str], bool],
    durations: Mapping[str, float],
    seed: int,
) -> list[T]:
    """Put the ``shuffled`` files first, heaviest first, and shuffle the tests inside each one.

    A file with no duration counts as the heaviest. The other files follow in their own order.
    """
    files: dict[str, list[T]] = {}
    for item in items:
        files.setdefault(file_of(item), []).append(item)
    moved = [f for f in files if shuffled(f)]
    moved.sort(key=lambda f: -durations.get(f, float("inf")))
    ordered: list[T] = []
    for file in moved:
        group = list(files[file])
        random.Random(f"{seed}:{file}").shuffle(group)
        ordered += group
    for file, group in files.items():
        if not shuffled(file):
            ordered += group
    return ordered
