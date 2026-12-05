"""A Python data run: ``transform(input)`` of each ``variants/<id>.py``. The TS twin is
``ts/src/services/data-runner.mts``, and both give the variant the same input."""

from __future__ import annotations

import copy
import hashlib
import json
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import Any, Literal

from launchwright.kernel import Clock, LaunchwrightError

from .files import call, function_of, read_json
from .ledger import RunFolder, iso
from .metrics import Record

#: The rows of each variant that the ledger keeps for the view.
MAX_ROWS = 200

type StorageReader = Callable[[str], bytes]


def file_reader(files: Mapping[str, str]) -> StorageReader:
    """A reader of the files that ``lw lab run`` wrote: ``files`` maps a storage key to its file."""

    def read(key: str) -> bytes:
        if key not in files:
            raise LaunchwrightError(
                "lab.input.reader", f"storage key {key} has no file in inputFiles of --settings"
            )
        return Path(files[key]).read_bytes()

    return read


def parse_input(name: str, data: bytes) -> Any:
    """A ``.json`` file parsed, a ``.jsonl`` file as a list of values, any other file as text."""
    text = data.decode("utf-8")
    try:
        if name.endswith(".json"):
            return json.loads(text)
        if name.endswith(".jsonl"):
            return [json.loads(line) for line in text.splitlines() if line.strip()]
    except ValueError as error:
        raise LaunchwrightError(
            "lab.input.invalid", f"input {name} is not JSON: {error}"
        ) from error
    return text


def _stored(folder: Path, reader: StorageReader | None) -> dict[str, Any]:
    entries = read_json(folder / "input.json")
    if not isinstance(entries, dict):
        raise LaunchwrightError("lab.input.invalid", "input.json is not an object of entries")
    if entries and reader is None:
        raise LaunchwrightError(
            "lab.input.reader", "input.json names storage keys, and this run has no storage reader"
        )
    out: dict[str, Any] = {}
    for name, entry in entries.items():
        if not (isinstance(entry, dict) and {"key", "sha256"} <= entry.keys()):
            raise LaunchwrightError(
                "lab.input.invalid", f"input.json entry {name} needs key and sha256"
            )
        data = reader(str(entry["key"])) if reader else b""
        if hashlib.sha256(data).hexdigest() != entry["sha256"]:
            raise LaunchwrightError(
                "lab.input.hash", f"input {name} (key {entry['key']}) differs from its sha256"
            )
        out[name] = parse_input(name, data)
    return out


def load_input(folder: Path, reader: StorageReader | None = None) -> dict[str, Any]:
    """The input of a data experiment by name: each file of ``input/`` and each entry of
    ``input.json``, which a storage reader reads and the sha256 checks."""
    out: dict[str, Any] = {}
    base = folder / "input"
    if base.is_dir():
        for path in sorted(p for p in base.rglob("*") if p.is_file()):
            rel = path.relative_to(base).as_posix()
            if not any(part.startswith(".") for part in rel.split("/")):
                out[rel] = parse_input(rel, path.read_bytes())
    if (folder / "input.json").is_file():
        stored = _stored(folder, reader)
        clash = sorted(stored.keys() & out.keys())
        if clash:
            raise LaunchwrightError(
                "lab.input.invalid", f"input {clash[0]} is in input/ and input.json"
            )
        out.update(stored)
    return out


def data_language(folder: Path, ids: list[str]) -> Literal["ts", "py"]:
    """The language of the variants. A mix of ``.mts`` and ``.py`` fails, and so does a variant
    without its file."""
    base = folder / "variants"
    suffixes = {p.suffix for p in base.iterdir() if p.is_file()} if base.is_dir() else set()
    if {".mts", ".py"} <= suffixes:
        raise LaunchwrightError(
            "lab.data.mixed", f"{base} mixes .mts and .py: one experiment uses one language"
        )
    lang: Literal["ts", "py"] = "py" if ".py" in suffixes else "ts"
    ext = ".py" if lang == "py" else ".mts"
    missing = [i for i in ids if not (base / f"{i}{ext}").is_file()]
    if missing:
        raise LaunchwrightError(
            "lab.data.variant", f"variant {missing[0]} has no file variants/{missing[0]}{ext}"
        )
    return lang


def _number(value: Any) -> bool:
    return value is None or (isinstance(value, int | float) and not isinstance(value, bool))


def _checked(vid: str, result: Any) -> tuple[list[Any], dict[str, float | None]]:
    if not isinstance(result, dict) or not isinstance(result.get("rows"), list):
        raise LaunchwrightError("lab.data.result", f"transform of {vid} gave no rows list")
    metrics = result.get("metrics", {})
    if not isinstance(metrics, dict):
        raise LaunchwrightError("lab.data.result", f"transform of {vid} gave metrics, not a map")
    bad = [k for k, v in metrics.items() if not _number(v)]
    if bad:
        raise LaunchwrightError(
            "lab.data.result", f"transform of {vid} gave metric {bad[0]}, not a number"
        )
    return result["rows"], {k: None if v is None else float(v) for k, v in metrics.items()}


async def run_data(
    folder: Path, run: RunFolder, ids: list[str], data: dict[str, Any], clock: Clock
) -> str | None:
    """Runs each variant that the ledger lacks. Gives ``marker`` when the stop marker ends it."""
    done = {r["unit"] for r in run.records()}
    for vid in ids:
        if f"data:{vid}" in done:
            continue
        if run.stop_requested():
            return "marker"
        path = folder / "variants" / f"{vid}.py"
        transform = function_of(
            path, "transform", f"lab_data_{folder.name}_{vid}".replace("-", "_")
        )
        rows, metrics = _checked(vid, await call(transform, copy.deepcopy(data)))
        run.append(
            {
                "unit": f"data:{vid}",
                "variant": vid,
                "metrics": metrics,
                "rowCount": len(rows),
                "rows": rows[:MAX_ROWS],
                "at": iso(clock.now()),
            }
        )
    return None


def data_result(records: list[Record], ids: list[str]) -> dict[str, Any]:
    """``result`` of ``run.json``: the metrics of each variant and its row count."""
    by_variant = {r["variant"]: r for r in records if r.get("unit", "").startswith("data:")}
    return {
        "variants": {
            vid: {**by_variant[vid]["metrics"], "rowCount": float(by_variant[vid]["rowCount"])}
            for vid in ids
            if vid in by_variant
        },
        "totalUsd": 0,
    }
