"""The run record files of pytest for ``lw test`` (``LW_TEST_RECORD_DIR``).

The controller process writes ``pytest-results.json`` (one ``FileResult`` per test file) and
``pytest-summary.json`` (skips, expected failures, seed, workers). JUnit goes to
``pytest-junit.xml`` through pytest's own ``--junitxml``.
"""

from __future__ import annotations

import json
from dataclasses import asdict, dataclass, field
from pathlib import Path

import pytest
from launchwright.testing.services.guards import tier_of
from launchwright.testing.services.workers import WorkerReport

JUNIT = "pytest-junit.xml"
RESULTS = "pytest-results.json"
SUMMARY = "pytest-summary.json"


@dataclass
class FileRecord:
    # None: a file outside the tier folders, such as a conftest.py that fails to import.
    tier: str | None
    seconds: float = 0.0
    tests: set[str] = field(default_factory=set)
    failures: list[str] = field(default_factory=list)
    crashed: bool = False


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

    def _file(self, path: str) -> FileRecord:
        if path not in self.files:
            self.files[path] = FileRecord(tier_of(self.rootdir / path, self.rootdir))
        return self.files[path]

    def pytest_collectreport(self, report: pytest.CollectReport) -> None:
        if report.failed:
            path = report.nodeid.split("::", 1)[0]
            self._file(path).failures.append(f"{report.nodeid}: {_first_line(report)}")

    def pytest_runtest_logreport(self, report: pytest.TestReport) -> None:
        record = self._file(report.nodeid.split("::", 1)[0])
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

    def pytest_sessionfinish(self, session: pytest.Session) -> None:
        self.folder.mkdir(parents=True, exist_ok=True)
        results = [
            {
                "path": path,
                "runner": "pytest",
                "tier": record.tier,
                "status": "crash" if record.crashed else "fail" if record.failures else "pass",
                "durationMs": round(record.seconds * 1000),
                "tests": len(record.tests),
                "failures": record.failures,
            }
            for path, record in sorted(self.files.items())
        ]
        summary = {
            "skips": self.skips,
            "xfails": self.xfails,
            "seed": self.seed,
            "workers": asdict(self.workers) if self.workers else None,
        }
        (self.folder / RESULTS).write_text(json.dumps(results, indent=2) + "\n")
        (self.folder / SUMMARY).write_text(json.dumps(summary, indent=2) + "\n")
