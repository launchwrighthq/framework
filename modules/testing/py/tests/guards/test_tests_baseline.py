"""The Python files of `directTime` in `tests-baseline.json` still read time directly.

A file leaves the baseline when it reads time through the Clock, so the list only
shrinks. The TS guards test `tests-baseline.test.mts` checks the TS files and the ceiling.
"""

from __future__ import annotations

import json
from pathlib import Path

from launchwright.testing.services.lint import Baseline, check_files

ROOT = next(p for p in Path(__file__).parents if (p / "tests-baseline.json").exists())


def test_lists_only_python_files_that_still_read_time_directly() -> None:
    listed = json.loads((ROOT / "tests-baseline.json").read_text())["directTime"]
    python = [p for p in listed if p.endswith(".py")]
    present = [ROOT / p for p in python if (ROOT / p).exists()]
    direct = {f.path for f in check_files(present, Baseline(ROOT)) if f.code == "lw/no-direct-time"}
    assert [p for p in python if p not in direct] == []
