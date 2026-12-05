"""The files of one experiment folder: ``meta.json``, JSON lines and the code files it holds."""

from __future__ import annotations

import importlib.util
import inspect
import json
import re
from collections.abc import Callable
from pathlib import Path
from types import ModuleType
from typing import Any

from launchwright.kernel import LaunchwrightError
from pydantic import ValidationError

from .models import SLUG_PATTERN, LabMeta

LAB_DIR = "lab"


def experiment_dir(root: Path, slug: str) -> Path:
    """``<root>/lab/<slug>``. Refuses a slug outside the slug rule and a folder that is missing."""
    if not re.match(SLUG_PATTERN, slug):
        raise LaunchwrightError(
            "lab.slug.invalid", f'"{slug}" is not a slug: use lowercase words joined by "-"'
        )
    folder = root / LAB_DIR / slug
    if not (folder / "meta.json").is_file():
        raise LaunchwrightError(
            "lab.experiment.missing", f"{folder} has no meta.json", context={"slug": slug}
        )
    return folder


def read_json(path: Path) -> Any:
    """The parsed JSON of ``path``. A missing file or bad JSON names the path."""
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise LaunchwrightError(
            "lab.file.invalid", f"{path} is not readable JSON: {error}", context={"path": str(path)}
        ) from error


def read_jsonl(path: Path) -> list[Any]:
    """One parsed value per line of ``path``. A blank line is skipped. A bad line fails."""
    out: list[Any] = []
    for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
        if not line.strip():
            continue
        try:
            out.append(json.loads(line))
        except ValueError as error:
            raise LaunchwrightError(
                "lab.file.invalid", f"{path} line {number} is not JSON: {error}"
            ) from error
    return out


def read_meta(folder: Path) -> LabMeta:
    """``meta.json`` of the experiment, checked by the meta model."""
    try:
        return LabMeta.model_validate(read_json(folder / "meta.json"))
    except ValidationError as error:
        raise LaunchwrightError(
            "lab.meta.invalid", f"{folder / 'meta.json'} breaks the meta schema: {error}"
        ) from error


def load_module(path: Path, name: str) -> ModuleType:
    """Imports the Python file ``path`` under the module name ``name``."""
    spec = importlib.util.spec_from_file_location(name, path)
    if spec is None or spec.loader is None:
        raise LaunchwrightError("lab.code.load", f"{path} cannot be imported")
    module = importlib.util.module_from_spec(spec)
    try:
        spec.loader.exec_module(module)
    except Exception as error:
        raise LaunchwrightError("lab.code.load", f"{path} failed to import: {error}") from error
    return module


def function_of(path: Path, name: str, module_name: str) -> Callable[..., Any]:
    """The function ``name`` of the file ``path``. A file without it names the file and the name."""
    found: object = getattr(load_module(path, module_name), name, None)
    if not callable(found):
        raise LaunchwrightError("lab.code.load", f"{path} defines no function {name}()")
    return found


async def call(fn: Callable[..., Any], *args: Any) -> Any:
    """Calls ``fn`` and awaits the result when it is awaitable."""
    value = fn(*args)
    return await value if inspect.isawaitable(value) else value
