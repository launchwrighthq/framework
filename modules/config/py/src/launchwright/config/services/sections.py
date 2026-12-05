"""The JSON Schemas of the TS module sections, for Python settings.

``sectionSchemaDocument`` of ``@launchwrighthq/config`` writes one JSON Schema per section from
the zod schema: ``{"version": 1, "sections": {"<section>": <schema>}}``. A Python process checks
a raw section against it with ``check_section``, and ``section_drift`` names each key where a
Python settings model differs from the TS section.
"""

from __future__ import annotations

import json
from collections.abc import Mapping
from pathlib import Path
from typing import Any

from jsonschema import Draft202012Validator
from jsonschema.exceptions import SchemaError
from launchwright.kernel import LaunchwrightError
from pydantic import BaseModel

SECTIONS_VERSION = 1
"""The ``version`` of a section schema document."""


def load_section_schemas(path: str | Path) -> dict[str, dict[str, Any]]:
    """The JSON Schema of each section in the document at ``path``. Raise
    ``config.sections.document`` for a file that is not one."""
    file = Path(path)
    try:
        data = json.loads(file.read_text())
    except (OSError, json.JSONDecodeError) as error:
        raise LaunchwrightError(
            "config.sections.document",
            f"Cannot read the section schema document {file}: {error}",
            context={"path": str(file)},
        ) from error
    valid = isinstance(data, dict) and data.get("version") == SECTIONS_VERSION
    sections = data.get("sections") if valid else None
    if not isinstance(sections, dict):
        raise LaunchwrightError(
            "config.sections.document",
            f"{file} is not a section schema document of version {SECTIONS_VERSION}.",
            context={"path": str(file)},
        )
    for name, schema in sections.items():
        try:
            Draft202012Validator.check_schema(schema)
        except SchemaError as error:
            raise LaunchwrightError(
                "config.sections.document",
                f'The schema of section "{name}" in {file} is invalid: {error.message}',
                context={"path": str(file), "section": name},
            ) from error
    return sections


def check_section(schema: Mapping[str, Any], raw: Mapping[str, Any]) -> list[str]:
    """The errors of a raw section against its TS schema, one line each with its path."""
    validator = Draft202012Validator(dict(schema))
    errors = sorted(validator.iter_errors(dict(raw)), key=lambda e: list(e.absolute_path))
    return [
        f"{'.'.join(str(p) for p in error.absolute_path) or '(section)'}: {error.message}"
        for error in errors
    ]


def section_drift(schema: Mapping[str, Any], model: type[BaseModel]) -> list[str]:
    """How the settings ``model`` differs from the TS section ``schema``, one line per key.

    A key that Python reads and TS does not declare differs, and so does a key whose two
    defaults differ. Only a default that is not an object or null counts: zod gives a nested
    section the default ``{}`` and fills its keys at parse time, and pydantic gives the filled
    object. The names are the input names of the model, its aliases first. A key that only TS
    declares does not count: Python may read a part of a section.
    """
    ts: Mapping[str, Any] = schema.get("properties", {})
    python: Mapping[str, Any] = model.model_json_schema(by_alias=True).get("properties", {})
    drift = []
    for key in sorted(python):
        if key not in ts:
            drift.append(f"{key}: Python reads it and the TS section has no such key")
            continue
        mine, theirs = python[key].get("default"), ts[key].get("default")
        if mine is None or theirs is None or isinstance(mine, dict) or isinstance(theirs, dict):
            continue
        if mine != theirs:
            drift.append(
                f"{key}: the default is {json.dumps(mine)} in Python and {json.dumps(theirs)} in TS"
            )
    return drift
