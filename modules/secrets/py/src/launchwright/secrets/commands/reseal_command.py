"""The plan form of ``lw secrets reseal`` as the console script ``lw-secrets-reseal``.

    lw-secrets-reseal --config lw.toml --plan app.sealed:RESEAL_PLAN [--dry-run] [--batch-size N]
    lw-secrets-reseal --config lw.toml --plan launchwright.secrets:ROTATE \\
        --columns app.sealed:RESEAL_PLAN [--dry-run] [--env-file .env.local]

``--config`` names a JSON (``.json``) or TOML file with the ``secrets`` and ``db`` sections.
``lw secrets reseal --plan`` writes it and runs this script with the env slice of the app, where
the env keys of ``secrets.sealed.keys`` hold the keys. ``--env-file`` names the env file of that
run, so a config error says which file to fix. Exit code 0 means that every table is
done, 1 that a value failed and its table rolled back (a dry run: that a value is bad), 2 bad
input.
"""

from __future__ import annotations

import argparse
import importlib
import json
import os
import sys
import tomllib
from collections.abc import Sequence
from pathlib import Path
from typing import Any, TextIO

from launchwright.kernel import BootError, LaunchwrightError, Settings

from ..provider import build_sealed_box
from ..services.reseal import (
    PlanEntry,
    ResealColumn,
    ResealReport,
    ResealStore,
    ResealTable,
    reseal,
)
from ..services.rotate import RotatePlan
from ..services.sealed_box import SealedBox
from ..settings import SecretsSettings

DESCRIPTION = "Seal the columns of a plan again with the current key of the sealed box"
USAGE_CODE = "secrets.command.usage"


def _usage(message: str) -> LaunchwrightError:
    return LaunchwrightError("secrets.command.usage", message)


def read_config(path: str) -> dict[str, Any]:
    """The sections of a ``.json`` file, else of a TOML file."""
    try:
        text = Path(path).read_text(encoding="utf-8")
        data = json.loads(text) if path.endswith(".json") else tomllib.loads(text)
    except (OSError, ValueError) as error:
        raise _usage(f"cannot read config {path}") from error
    if not isinstance(data, dict):
        raise _usage(f"config {path} must hold an object of sections")
    return data


def load_object(spec: str) -> Any:
    """The object that ``module.path:NAME`` names."""
    module_name, _, attr = spec.partition(":")
    if not module_name or not attr:
        raise _usage(f"{spec} must have the form module.path:NAME")
    try:
        return getattr(importlib.import_module(module_name), attr)
    except (ImportError, AttributeError) as error:
        raise _usage(f"cannot import {spec}") from error


def _columns(value: Any, spec: str) -> list[PlanEntry]:
    entries = (ResealColumn, ResealTable)
    if not isinstance(value, Sequence) or not all(isinstance(c, entries) for c in value):
        raise _usage(f"{spec} must be a list of ResealColumn and ResealTable")
    return list(value)


def plan_columns(plan: str, columns: str | None, box: SealedBox) -> list[PlanEntry]:
    """The columns of ``--plan``. A ``RotatePlan`` takes its columns from ``--columns``."""
    target = load_object(plan)
    if not isinstance(target, RotatePlan):
        return _columns(target, plan)
    if columns is None:
        raise _usage(f"{plan} needs --columns module.path:NAME, the plan of the sealed columns")
    return target.columns(_columns(load_object(columns), columns), box)


def write_report(report: ResealReport, out: TextIO, err: TextIO) -> None:
    """One line per column with its counts, then each failure. No line holds a value."""
    for c in report.columns:
        note = ""
        if c.rolled_back:
            note = " (rolled back)"
        elif report.dry_run:
            note = " (dry run, nothing written)"
        out.write(
            f"{c.label}: read {c.read}, sealed {c.sealed},"
            f" skipped {c.skipped}, failed {c.failed}{note}\n"
        )
    for failure in report.failures:
        err.write(f"lw secrets reseal: {failure.message}\n")


def _batch_size(text: str) -> int:
    if not text.isdigit() or int(text) < 1:
        raise argparse.ArgumentTypeError(f"must be an integer of 1 or more, not {text}")
    return int(text)


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="lw-secrets-reseal", description=DESCRIPTION)
    parser.add_argument("--config", required=True, help="JSON or TOML file with secrets and db")
    parser.add_argument("--plan", required=True, help="module.path:NAME of the plan")
    parser.add_argument("--columns", help="module.path:NAME of the columns of a rotation")
    parser.add_argument("--dry-run", action="store_true", help="open every value, write nothing")
    parser.add_argument(
        "--batch-size", type=_batch_size, help="rows per fetch (default 1000); ResealTable wins"
    )
    parser.add_argument("--env-file", help="the env file of the run, named in a config error")
    return parser


def config_source(args: argparse.Namespace) -> str:
    """What a config error names as the env file: ``--env-file``, else the config file."""
    if args.env_file:
        return str(args.env_file)
    return f"none, the values come from {args.config}"


def postgres_store(config: Settings) -> ResealStore:
    """The store on the database of section ``db``. It loads the optional ``db`` extra here."""
    try:
        from launchwright.db import DbSettings

        from ..services.reseal_store import PostgresResealStore
    except ImportError as error:
        raise _usage("lw secrets reseal needs the db module; run lw add db") from error
    db = config.section("db", DbSettings)
    batch_size = config.section("secrets", SecretsSettings).reseal_batch_size
    return PostgresResealStore(db.url, db.db_schema, batch_size=batch_size)


def run(args: argparse.Namespace, out: TextIO, err: TextIO, store: ResealStore | None) -> int:
    config = Settings(read_config(args.config), env_file=config_source(args))
    # The CLI runs this script with the env slice of the app, so the process env is that slice.
    box = build_sealed_box(config.section("secrets", SecretsSettings), os.environ)
    columns = plan_columns(args.plan, args.columns, box)
    if store is None:
        store = postgres_store(config)
    report = reseal(columns, box, store, dry_run=args.dry_run, batch_size=args.batch_size)
    write_report(report, out, err)
    return 0 if report.failure is None else 1


def main(
    argv: Sequence[str] | None = None,
    out: TextIO = sys.stdout,
    err: TextIO = sys.stderr,
    store: ResealStore | None = None,
) -> int:
    """``store`` replaces the Postgres store of config ``db``."""
    args = _parser().parse_args(argv)
    try:
        return run(args, out, err, store)
    except BootError as error:
        err.write(f"lw secrets reseal: {error}\n")
        return 2
    except LaunchwrightError as error:
        err.write(f"lw secrets reseal: {error.message}\n")
        return 2 if error.code == USAGE_CODE else 1


if __name__ == "__main__":
    raise SystemExit(main())
