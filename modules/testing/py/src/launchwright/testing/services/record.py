"""The run record files of pytest for ``lw test`` (``LW_TEST_RECORD_DIR``).

The controller process appends one ``FileResult`` line to ``pytest-progress.jsonl`` as each
test file ends, so a stopped run keeps the files that finished. At the end it writes
``pytest-results.json`` (one ``FileResult`` per test file) and ``pytest-summary.json`` (skips,
expected failures, seed, workers). JUnit goes to ``pytest-junit.xml`` through ``--junitxml``.
"""

from __future__ import annotations

import json
from collections import Counter
from collections.abc import Iterable
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

import pytest
from launchwright.testing.services.guards import paused, tier_of
from launchwright.testing.services.workers import WorkerReport

JUNIT = "pytest-junit.xml"
RESULTS = "pytest-results.json"
SUMMARY = "pytest-summary.json"
PROGRESS = "pytest-progress.jsonl"


@dataclass
class FileRecord:
    # None: a file outside the tier folders, such as a conftest.py that fails to import.
    tier: str | None
    seconds: float = 0.0
    tests: set[str] = field(default_factory=set)
    failures: list[str] = field(default_factory=list)
    crashed: bool = False


def _path(nodeid: str) -> str:
    return nodeid.split("::", 1)[0]


def _first_line(report: pytest.TestReport | pytest.CollectReport) -> str:
    crash = getattr(report.longrepr, "reprcrash", None)
    text = str(crash.message) if crash is not None else str(report.longrepr)
    return next((line.strip() for line in text.splitlines() if line.strip()), "")


class RunRecorder:
    """A pytest plugin that collects the reports and writes the record files at the end."""

    def __init__(self, folder: Path, rootdir: Path, seed: int, workers: WorkerReport | None):
        self.folder = folder
        self.rootdir = rootdir
        self.seed = seed
        self.workers = workers
        self.files: dict[str, FileRecord] = {}
        self.skips = 0
        self.xfails: list[dict[str, str]] = []
        # The tests of each file that have not ended, from the collection; None before it.
        self.left: Counter[str] | None = None
        self.ended: set[str] = set()

    def _file(self, path: str) -> FileRecord:
        if path not in self.files:
            self.files[path] = FileRecord(tier_of(self.rootdir / path, self.rootdir))
        return self.files[path]

    def _result(self, path: str) -> dict[str, Any]:
        record = self.files[path]
        return {
            "path": path,
            "runner": "pytest",
            "tier": record.tier,
            "status": "crash" if record.crashed else "fail" if record.failures else "pass",
            "durationMs": round(record.seconds * 1000),
            "tests": len(record.tests),
            "failures": record.failures,
        }

    def _end(self, path: str) -> None:
        """Appends the result of a file that ended, once. One write per line.

        Without xdist the last teardown report comes while the test guards still watch the test,
        so the write runs with the guards paused.
        """
        if path in self.ended:
            return
        self.ended.add(path)
        with paused():
            self.folder.mkdir(parents=True, exist_ok=True)
            with (self.folder / PROGRESS).open("a") as progress:
                progress.write(json.dumps(self._result(path)) + "\n")

    def _expect(self, nodeids: Iterable[str]) -> None:
        if self.left is None:
            self.left = Counter(_path(nodeid) for nodeid in nodeids)

    def pytest_collection_finish(self, session: pytest.Session) -> None:
        if session.items:
            self._expect(item.nodeid for item in session.items)

    @pytest.hookimpl(optionalhook=True)
    def pytest_xdist_node_collection_finished(self, node: object, ids: list[str]) -> None:
        """The controller of an xdist run collects nothing: the first worker gives the test IDs."""
        self._expect(ids)

    def pytest_collectreport(self, report: pytest.CollectReport) -> None:
        if report.failed:
            path = _path(report.nodeid)
            self._file(path).failures.append(f"{report.nodeid}: {_first_line(report)}")
            self._end(path)

    def pytest_runtest_logreport(self, report: pytest.TestReport) -> None:
        path = _path(report.nodeid)
        record = self._file(path)
        record.seconds += report.duration
        if report.when == "call" or not report.passed:
            record.tests.add(report.nodeid)
        if report.failed:
            record.failures.append(f"{report.nodeid}: {_first_line(report)}")
            record.crashed = record.crashed or report.when not in ("setup", "call", "teardown")
        elif report.skipped and hasattr(report, "wasxfail"):
            self.xfails.append({"test": report.nodeid, "reason": str(report.wasxfail)})
        elif report.skipped:
            self.skips += 1
        if report.when == "teardown" and self.left is not None:
            self.left[path] -= 1
            if self.left[path] <= 0:
                self._end(path)

    def pytest_sessionfinish(self, session: pytest.Session) -> None:
        self.folder.mkdir(parents=True, exist_ok=True)
        results = [self._result(path) for path in sorted(self.files)]
        summary = {
            "skips": self.skips,
            "xfails": self.xfails,
            "seed": self.seed,
            "workers": asdict(self.workers) if self.workers else None,
        }
        (self.folder / RESULTS).write_text(json.dumps(results, indent=2) + "\n")
        (self.folder / SUMMARY).write_text(json.dumps(summary, indent=2) + "\n")
