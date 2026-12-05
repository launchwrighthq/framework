"""The ``db`` section of ``contracts/apps.json``: the defaults of ``db_session_class`` and
``db_batch_template``. ``lw apps contract`` writes the module sections under ``sections``."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from launchwright.db.services.engine import import_session_class
from launchwright.db.settings import DbPythonSettings, DbTestingSettings
from launchwright.kernel import LaunchwrightError, project_root
from pydantic import BaseModel, ValidationError
from sqlalchemy import orm

APPS_FILE = Path("contracts") / "apps.json"


def contract_session_class(start: Path) -> type[orm.Session]:
    """The class of ``db.python.sessionClass`` in the project of ``start``, else
    ``orm.Session``."""
    python = _key(start, "python", DbPythonSettings)
    return import_session_class(python.session_class)


def contract_batch_template(start: Path) -> bool:
    """``db.testing.batchTemplate`` in the project of ``start``, else False."""
    return _key(start, "testing", DbTestingSettings).batch_template


def _key[M: BaseModel](start: Path, name: str, model: type[M]) -> M:
    path = project_root(start) / APPS_FILE
    value = _db_section(path).get(name, {})
    try:
        return model.model_validate(value)
    except ValidationError as error:
        raise _contract_error(path, f"db.{name} is not valid: {error}") from error


def _db_section(path: Path) -> dict[str, Any]:
    """The ``db`` section of the file at ``path``. Empty without the file or the section."""
    try:
        document = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}
    except (OSError, ValueError) as error:
        raise _contract_error(path, "the file is not JSON") from error
    sections = document.get("sections", {}) if isinstance(document, dict) else None
    section = sections.get("db", {}) if isinstance(sections, dict) else None
    if not isinstance(section, dict):
        raise _contract_error(path, "sections.db must be an object")
    return section


def _contract_error(path: Path, problem: str) -> LaunchwrightError:
    return LaunchwrightError(
        "db.testing.contract",
        f"Cannot read the db section of {path}: {problem}. Run lw apps contract.",
        context={"file": str(path)},
    )
