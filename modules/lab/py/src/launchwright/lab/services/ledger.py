"""The run folder ``runs/<run id>/``: ``run.json``, the ledger ``records.jsonl``, ``out/`` and the
``stop`` marker. A ledger line is one finished unit. A run resumes from its ledger, so a unit that
is in the ledger never runs again in that run. The TS twin is ``ts/src/services/ledger.mts``."""

from __future__ import annotations

import hashlib
import json
import os
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from launchwright.kernel import LaunchwrightError
from pydantic import ValidationError

from .models import RunRecord

RUNS = "runs"
RUN_FILE = "run.json"
RECORDS = "records.jsonl"
STOP = "stop"
OUT = "out"
INPUT_FILES = ("input.json", "cases.jsonl", "variants.json", "task.py", "rubric.md", "score.py")
INPUT_DIRS = ("input", "variants")


def iso(moment: datetime) -> str:
    """A UTC time with milliseconds, as ``Date.toISOString`` writes it."""
    utc = moment.astimezone(UTC)
    return utc.strftime("%Y-%m-%dT%H:%M:%S.") + f"{utc.microsecond // 1000:03d}Z"


def _hidden(rel: Path) -> bool:
    return any(part.startswith(".") or part == "__pycache__" for part in rel.parts)


def hash_inputs(folder: Path) -> dict[str, str]:
    """The sha256 of each input and code file of the experiment, by path in the folder."""
    paths = [folder / name for name in INPUT_FILES if (folder / name).is_file()]
    for name in INPUT_DIRS:
        if (folder / name).is_dir():
            found = (folder / name).rglob("*")
            paths += [p for p in found if p.is_file() and not _hidden(p.relative_to(folder))]
    return {
        p.relative_to(folder).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
        for p in sorted(paths)
    }


@dataclass(frozen=True)
class RunFolder:
    dir: Path

    @property
    def id(self) -> str:
        return self.dir.name

    def read(self) -> dict[str, Any]:
        """``run.json``, checked by the run model."""
        path = self.dir / RUN_FILE
        try:
            doc = json.loads(path.read_text(encoding="utf-8"))
            RunRecord.model_validate(doc)
        except (OSError, ValueError, ValidationError) as error:
            raise LaunchwrightError(
                "lab.run.invalid", f"{path} is not a valid run: {error}"
            ) from error
        return dict(doc)

    def write(self, run: dict[str, Any]) -> None:
        """Checks ``run`` by the run model and replaces ``run.json`` in one rename."""
        try:
            RunRecord.model_validate(run)
        except ValidationError as error:
            raise LaunchwrightError(
                "lab.run.invalid", f"run {self.id} breaks the run schema: {error}"
            ) from error
        tmp = self.dir / f".{RUN_FILE}.tmp"
        tmp.write_text(json.dumps(run, indent=2) + "\n", encoding="utf-8")
        os.replace(tmp, self.dir / RUN_FILE)

    def records(self) -> list[dict[str, Any]]:
        """The finished units. A last line without its newline is a torn write and is left out."""
        path = self.dir / RECORDS
        if not path.is_file():
            return []
        lines = path.read_text(encoding="utf-8").split("\n")
        out: list[dict[str, Any]] = []
        for number, line in enumerate(lines[:-1], start=1):
            try:
                out.append(json.loads(line))
            except ValueError as error:
                raise LaunchwrightError(
                    "lab.ledger.invalid", f"{path} line {number} is not JSON: {error}"
                ) from error
        return out

    def repair(self) -> None:
        """Cuts a torn last line, so the next append starts on a line of its own."""
        path = self.dir / RECORDS
        if not path.is_file():
            return
        data = path.read_bytes()
        if data and not data.endswith(b"\n"):
            path.write_bytes(data[: data.rfind(b"\n") + 1])

    def append(self, record: dict[str, Any]) -> None:
        with (self.dir / RECORDS).open("a", encoding="utf-8") as ledger:
            ledger.write(json.dumps(record, ensure_ascii=False) + "\n")

    def stop_requested(self) -> bool:
        return (self.dir / STOP).exists()

    def clear_stop(self) -> None:
        (self.dir / STOP).unlink(missing_ok=True)


def runs_of(folder: Path) -> list[RunFolder]:
    """The runs of the experiment, newest first by start time."""
    base = folder / RUNS
    found = (
        [RunFolder(d) for d in base.iterdir() if (d / RUN_FILE).is_file()] if base.is_dir() else []
    )
    return sorted(found, key=lambda r: (r.read()["startedAt"], r.id), reverse=True)


def newest_unfinished(folder: Path) -> RunFolder | None:
    return next((r for r in runs_of(folder) if "finishedAt" not in r.read()), None)


def new_run_id(now: datetime, commit: str, folder: Path) -> str:
    """The start minute and the commit, or the start second when the minute is taken."""
    utc = now.astimezone(UTC)
    for stamp in (utc.strftime("%Y%m%d-%H%M"), utc.strftime("%Y%m%d-%H%M%S")):
        run_id = f"{stamp}-{commit}"
        if not (folder / RUNS / run_id).exists():
            return run_id
    raise LaunchwrightError("lab.run.exists", f"run {run_id} exists; start the run again")


def open_run(
    folder: Path, *, commit: str, variants: list[str], flags: dict[str, Any], now: datetime
) -> tuple[RunFolder, bool]:
    """The newest unfinished run when its commit, variants and inputs match, else a new run.
    Gives the run and True when it resumes. A resumed run takes ``flags`` and loses its marker."""
    inputs = hash_inputs(folder)
    last = newest_unfinished(folder)
    if last is not None:
        doc = last.read()
        if (doc["commit"], doc["variants"], doc["inputs"]) == (commit, variants, inputs):
            last.repair()
            last.clear_stop()
            last.write({**doc, "flags": flags})
            return last, True
    run = RunFolder(folder / RUNS / new_run_id(now, commit, folder))
    (run.dir / OUT).mkdir(parents=True)
    doc = {
        "id": run.id,
        "commit": commit,
        "startedAt": iso(now),
        "variants": variants,
        "inputs": inputs,
        "flags": flags,
        "result": {"variants": {}, "totalUsd": 0},
    }
    run.write(doc)
    return run, False


def request_stop(folder: Path) -> str:
    """Writes the ``stop`` marker into the newest unfinished run and gives its id."""
    run = newest_unfinished(folder)
    if run is None:
        raise LaunchwrightError("lab.run.none", f"{folder} has no unfinished run to stop")
    (run.dir / STOP).write_text("", encoding="utf-8")
    return run.id
