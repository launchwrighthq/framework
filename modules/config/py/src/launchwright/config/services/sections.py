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
from typing import Any, get_args

from jsonschema import Draft202012Validator
from jsonschema.exceptions import SchemaError
from launchwright.kernel import LaunchwrightError, SectionModel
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


def _objects(schema: Mapping[str, Any]) -> list[Mapping[str, Any]]:
    """The object schemas that a JSON Schema stands for: an ``anyOf`` or ``oneOf`` opens up."""
    options = schema.get("anyOf", schema.get("oneOf"))
    if isinstance(options, list):
        return [o for option in options for o in _objects(option)]
    return [schema] if "properties" in schema else []


def _python_models(annotation: Any) -> list[type[SectionModel]]:
    """The strict models of a field annotation, through ``X | None``, ``list`` and ``dict``."""
    if isinstance(annotation, type) and issubclass(annotation, SectionModel):
        return [annotation]
    return [m for arg in get_args(annotation) for m in _python_models(arg)]


def _children(ts: Mapping[str, Any]) -> list[Mapping[str, Any]]:
    """The schemas below a property: itself, a record value and an array item."""
    out = [ts]
    for key in ("additionalProperties", "items"):
        if isinstance(ts.get(key), Mapping):
            out += _children(ts[key])
    for option in ts.get("anyOf", ts.get("oneOf", [])):
        out += _children(option)
    return out


def strict_drift(schema: Mapping[str, Any], model: type[BaseModel], path: str = "") -> list[str]:
    """Where the strict settings ``model`` would refuse a key that the TS section declares.

    A ``SectionModel`` refuses every key that it neither reads nor names in ``ts_keys``. A key
    of the TS section that it misses fails the boot of a project that sets it, and a name in
    ``ts_keys`` that the TS section does not declare is stale. Nested strict models are checked
    against the nested TS objects.
    """
    if not issubclass(model, SectionModel):
        return []
    ts = {k: v for o in _objects(schema) for k, v in o.get("properties", {}).items()}
    if not ts or model.model_config.get("extra") != "forbid":
        return []
    by_name = bool(model.model_config.get("populate_by_name"))
    names = {f.alias or name: f for name, f in model.model_fields.items()}
    names |= {name: f for name, f in model.model_fields.items() if by_name}
    missed = [key for key in ts if key not in names and key not in model.ts_keys]
    refused = "TS declares it, and Python neither reads nor ignores it"
    drift = [f"{path}{key}: {refused}" for key in missed]
    stale = model.ts_keys - ts.keys()
    drift += [f"{path}{key}: in ts_keys, and the TS section has no such key" for key in stale]
    for key, field in names.items():
        for nested in (n for sub in _children(ts.get(key, {})) for n in _objects(sub)):
            for child in _python_models(field.annotation):
                drift += strict_drift(nested, child, f"{path}{key}.")
    return sorted(set(drift))
