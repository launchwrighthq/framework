"""The console script ``lw-lab``. ``lw lab run`` calls it for a model run and a Python data run.

    lw-lab run <slug> [--root DIR] [--commit SHA] [--settings FILE|-] [--dry-run]
        [--allow-network] [--rent] [--max-usd N] [--concurrency 1,8,32] [--baseline RUN_ID]
    lw-lab stop <slug> [--root DIR]

``--settings`` names a JSON file, or ``-`` for stdin, with the sections ``lab``, ``llm`` and
``db``, ``keys``: the API key of each ``keyRef``, and ``inputFiles``: the file that holds each
``input.json`` storage key of a data run. Exit code 0 is a finished run or a dry run,
1 a baseline regression, 2 a refusal or bad input, 3 a run that stopped before its last unit.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import subprocess
import sys
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any, TextIO

from launchwright.kernel import LaunchwrightError, Settings, SystemClock
from launchwright.llm import build_manager

from ..services.data_run import StorageReader, file_reader
from ..services.flags import RunFlags
from ..services.runs import EXIT_REFUSED, RunDeps, run_experiment, stop_experiment
from ..settings import LabSettings


def _levels(text: str) -> tuple[int, ...]:
    try:
        levels = tuple(int(part) for part in text.split(","))
    except ValueError as error:
        raise argparse.ArgumentTypeError(f"{text} is not a list of whole numbers") from error
    if not levels or min(levels) < 1:
        raise argparse.ArgumentTypeError(f"{text} needs levels of 1 or more")
    return levels


def parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="lw-lab")
    sub = p.add_subparsers(dest="command", required=True)
    run = sub.add_parser("run")
    stop = sub.add_parser("stop")
    for each in (run, stop):
        each.add_argument("slug")
        each.add_argument("--root", default=".")
    run.add_argument("--commit")
    run.add_argument("--settings")
    run.add_argument("--dry-run", action="store_true")
    run.add_argument("--allow-network", action="store_true")
    run.add_argument("--rent", action="store_true")
    run.add_argument("--max-usd", type=float)
    run.add_argument("--concurrency", type=_levels, default=(1,))
    run.add_argument("--baseline")
    return p


def _settings(source: str | None, stdin: TextIO) -> dict[str, Any]:
    if source is None:
        return {}
    text = stdin.read() if source == "-" else Path(source).read_text(encoding="utf-8")
    data = json.loads(text)
    if not isinstance(data, dict):
        raise LaunchwrightError(
            "lab.settings.invalid", "--settings holds JSON that is not an object"
        )
    return data


def _commit(root: Path) -> str:
    done = subprocess.run(
        ["git", "rev-parse", "--short=8", "HEAD"],
        cwd=root,
        capture_output=True,
        text=True,
        check=False,
    )
    if done.returncode != 0:
        raise LaunchwrightError(
            "lab.commit.missing", f"{root} has no commit: {done.stderr.strip()}"
        )
    return done.stdout.strip()


def _reader(files: Any) -> StorageReader | None:
    if files is None:
        return None
    if not isinstance(files, dict) or not all(isinstance(v, str) for v in files.values()):
        raise LaunchwrightError(
            "lab.settings.invalid", "inputFiles of --settings is not a map of key to file"
        )
    return file_reader(files)


def _deps(args: argparse.Namespace, data: Mapping[str, Any], root: Path) -> RunDeps:
    keys = data.get("keys") or {}

    async def key_of(ref: str) -> str | None:
        value = keys.get(ref)
        return value if isinstance(value, str) else None

    settings = Settings({k: v for k, v in data.items() if k not in ("keys", "inputFiles")})
    manager = build_manager(settings, keys=key_of) if "llm" in data else None
    return RunDeps(
        clock=SystemClock(),
        commit=args.commit or _commit(root),
        out=print,
        manager=manager,
        settings=settings.section("lab", LabSettings),
        read_storage=_reader(data.get("inputFiles")),
    )


def main(argv: Sequence[str] | None = None, stdin: TextIO | None = None) -> int:
    args = parser().parse_args(argv)
    root = Path(args.root)
    try:
        if args.command == "stop":
            print(f"run {stop_experiment(root, args.slug)} stops at its next unit")
            return 0
        flags = RunFlags(
            args.dry_run,
            args.allow_network,
            args.rent,
            args.max_usd,
            args.concurrency,
            args.baseline,
        )
        deps = _deps(args, _settings(args.settings, stdin or sys.stdin), root)
        return asyncio.run(run_experiment(root, args.slug, flags, deps)).code
    except (LaunchwrightError, OSError, ValueError) as error:
        print(f"lw-lab: {error}", file=sys.stderr)
        return EXIT_REFUSED


if __name__ == "__main__":
    sys.exit(main())
