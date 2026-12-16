"""The env.toml registry and env slices per app.

contracts/env.schema.json fixes the format. The TS side (`@launchwrighthq/env`) has the same rules
and the same problem messages. A problem message names a file, a key, a field and a type. It never
holds a value.
"""

from __future__ import annotations

import json
import re
import tomllib
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from os import PathLike
from typing import Any, Literal, cast

from launchwright.kernel import STAMP_VARS, LaunchwrightError

EnvKeyType = Literal["string", "int", "bool", "url", "enum", "json", "float", "decimal", "path"]
# Who reads a key: the apps, the deploy run and CI (operator), both of them, or the commands of a
# workstation and CI only (tool). None means app. No app slice holds a tool key.
EnvKeyScope = Literal["app", "operator", "both", "tool"]
SCOPES: tuple[str, ...] = ("app", "operator", "both", "tool")

TYPES: tuple[str, ...] = (
    "string",
    "int",
    "bool",
    "url",
    "enum",
    "json",
    "float",
    "decimal",
    "path",
)
FIELDS = (
    "type",
    "secret",
    "required",
    "default",
    "example",
    "enum",
    "apps",
    "summary",
    "block",
    "scope",
    "launcher",
    "environments",
)
FAMILY_FIELDS = (*FIELDS, "members")
REQUIRED_FIELDS = ("type", "secret", "summary", "block")
TABLES = ("keys", "families", "environments")
KEY_NAME = re.compile(r"[A-Z][A-Z0-9_]*")
# The stamp variables of the kernel. CI sets them, so no env.toml declares them.
BUILD_KEYS = frozenset(STAMP_VARS.values())
# A family name: UPPER_SNAKE_CASE with one <PART> placeholder, for example LLM_<NAME>_API_KEY.
FAMILY_NAME = re.compile(r"([A-Z][A-Z0-9_]*)?<[A-Z]+>([A-Z0-9_]*)")
MEMBER = re.compile(r"[A-Z0-9][A-Z0-9_]*")
NAME = re.compile(r"[a-z][a-z0-9_-]*")
# An entry of an `apps` list: an app, or one process of it as <app>.<process>.
APP_NAME = re.compile(r"[a-z][a-z0-9_-]*(?:\.[a-z][a-z0-9_-]*)?")
INT = re.compile(r"-?[0-9]+")
DECIMAL = re.compile(r"[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)")
FLOAT = re.compile(DECIMAL.pattern + r"(?:[eE][+-]?[0-9]+)?")
URL_VALUE = re.compile(r"[A-Za-z][A-Za-z0-9+.-]*://[^\x00-\x20\x7f]+")
TOML_POSITION = re.compile(r"\(at line (\d+), column (\d+)\)")
# The L1 header rule, as check_env_layout.py and the TS layout check apply it.
RULE_CHARS = re.compile(r"[─═=]|-{2,}")


@dataclass
class EnvKey:
    name: str
    type: EnvKeyType
    secret: bool
    required: bool
    summary: str
    block: str
    default: str | None = None
    enum: list[str] | None = None
    apps: list[str] | None = None
    # The family that this key is a member of, for example BOT_TOKEN_<SLUG>.
    family: str | None = None
    scope: EnvKeyScope | None = None
    # A value that the templates show when the key has no default. The loader never reads it.
    example: str | None = None
    # True when a launcher sets the key. No template and no env file holds it.
    launcher: bool | None = None
    # The environments that hold the key. None means every environment.
    environments: list[str] | None = None


@dataclass
class EnvFamily:
    """One declaration for keys whose name holds a variable part, such as BOT_TOKEN_<SLUG>."""

    name: str
    type: EnvKeyType
    secret: bool
    required: bool
    summary: str
    block: str
    default: str | None = None
    enum: list[str] | None = None
    apps: list[str] | None = None
    members: list[str] = field(default_factory=list)
    scope: EnvKeyScope | None = None
    example: str | None = None
    launcher: bool | None = None
    environments: list[str] | None = None


@dataclass
class EnvRegistry:
    keys: list[EnvKey] = field(default_factory=list)
    environments: dict[str, dict[str, str]] = field(default_factory=dict)
    families: list[EnvFamily] = field(default_factory=list)


def key_in_environment(key: EnvKey | EnvFamily, environment: str) -> bool:
    """True when `environment` holds the key: its `environments` list names it, or it has none."""
    return key.environments is None or environment in key.environments


def family_member(family: str, key: str) -> str | None:
    """The member part of `key` in family `family`, or None when the key is not a member."""
    match = FAMILY_NAME.fullmatch(family)
    if match is None:
        return None
    prefix, suffix = match[1] or "", match[2] or ""
    if not key.startswith(prefix) or not key.endswith(suffix):
        return None
    if len(key) <= len(prefix) + len(suffix):
        return None
    part = key[len(prefix) : len(key) - len(suffix)]
    return part if MEMBER.fullmatch(part) else None


def family_key(family: str, part: str) -> str:
    """The key name of member `part` of `family`."""
    return re.sub(r"<[A-Z]+>", part, family, count=1)


def _member_key(family: EnvFamily, name: str) -> EnvKey:
    return EnvKey(
        name=name,
        type=family.type,
        secret=family.secret,
        required=family.required,
        summary=family.summary,
        block=family.block,
        default=family.default,
        enum=list(family.enum) if family.enum is not None else None,
        apps=list(family.apps) if family.apps is not None else None,
        family=family.name,
        scope=family.scope,
        example=family.example,
        launcher=family.launcher,
        environments=list(family.environments) if family.environments is not None else None,
    )


def declared_key(registry: EnvRegistry, name: str) -> EnvKey | None:
    """The declaration of `name`: a registry key or a family member. None when none declares it."""
    for key in registry.keys:
        if key.name == name:
            return key
    for family in registry.families:
        if family_member(family.name, name) is not None:
            return _member_key(family, name)
    return None


class EnvRegistryError(LaunchwrightError):
    """One or more problems in the env.toml files, code `env.registry.invalid`.

    `problems` (also in `context["problems"]`) holds one line per problem.
    """

    def __init__(self, problems: list[str]) -> None:
        self.problems = problems
        count = "one problem" if len(problems) == 1 else f"{len(problems)} problems"
        super().__init__(
            "env.registry.invalid",
            f"env.toml: {count}\n" + "\n".join(problems),
            context={"problems": problems},
        )


@dataclass
class _Declared:
    path: str
    fields: dict[str, Any]


def _title_problem(line: str) -> str | None:
    """Why a header line breaks L1, or None when it does not."""
    if not line.startswith("# "):
        return "a header is `# ` then a title"
    title = line[2:]
    if title.strip() == "":
        return "the header title is empty"
    if title != title.strip() or "  " in title:
        return "the header title has extra spaces"
    if RULE_CHARS.search(title) or "-" in title.split():
        return "the header title has rule characters"
    if title.endswith(":"):
        return "the header title ends in a colon"
    if not 1 <= len(title.split()) <= 3:
        return "the header title is not 1 to 3 words"
    return None


def _one_line(value: object) -> bool:
    return isinstance(value, str) and "\n" not in value and "\r" not in value


def _field_problem(name: str, value: object) -> str | None:
    """Why a field value has the wrong shape, or None when it is right."""
    if name == "type":
        return None if value in TYPES else f"must be one of {', '.join(TYPES)}"
    if name in ("secret", "required", "launcher"):
        return None if isinstance(value, bool) else "must be a boolean"
    if name in ("default", "example"):
        return None if _one_line(value) else "must be one line of text"
    if name == "enum":
        ok = isinstance(value, list) and all(_one_line(entry) for entry in value)
        return None if ok else "must be a list of one-line strings"
    if name == "apps":
        ok = isinstance(value, list) and all(
            isinstance(e, str) and APP_NAME.fullmatch(e) for e in value
        )
        return None if ok else "must be a list of app names"
    if name == "summary":
        return None if _one_line(value) and value != "" else "must be one line of text"
    if name == "scope":
        return None if value in SCOPES else f"must be one of {', '.join(SCOPES)}"
    if name == "members":
        ok = isinstance(value, list) and all(
            isinstance(e, str) and MEMBER.fullmatch(e) for e in value
        )
        return None if ok else "must be a list of UPPER_SNAKE_CASE parts"
    if name == "environments":
        ok = (
            isinstance(value, list)
            and len(value) > 0
            and all(isinstance(e, str) and NAME.fullmatch(e) for e in value)
        )
        return None if ok else "must be a non-empty list of environment names"
    if not isinstance(value, str):
        return "must be a string"
    problem = _title_problem(f"# {value}")
    return None if problem is None else f": {problem}"


def _reject_constant(name: str) -> object:
    raise ValueError(f"JSON constant {name} is not allowed")


def _matches_type(type_: str, enum: list[str] | None, value: str) -> bool:
    """True when a non-empty value parses as the type. An empty value always matches."""
    if value == "" or type_ in ("string", "path"):
        return True
    if type_ == "int":
        return INT.fullmatch(value) is not None
    if type_ == "float":
        return FLOAT.fullmatch(value) is not None
    if type_ == "decimal":
        return DECIMAL.fullmatch(value) is not None
    if type_ == "bool":
        return value in ("true", "false")
    if type_ == "url":
        return URL_VALUE.fullmatch(value) is not None
    if type_ == "enum":
        return value in (enum or [])
    try:
        json.loads(value, parse_constant=_reject_constant)
    except ValueError:
        return False
    return True


def _add_entries(
    path: str, kind: str, table: object, into: dict[str, _Declared], problems: list[str]
) -> None:
    """Adds the entries of one `keys` (kind `key`) or `families` (kind `family`) table."""
    if not isinstance(table, dict):
        problems.append(f"{path}: '{'keys' if kind == 'key' else 'families'}' must be a table")
        return
    fields = FIELDS if kind == "key" else FAMILY_FIELDS
    for name, entry in table.items():
        if kind == "key" and not KEY_NAME.fullmatch(name):
            problems.append(f"{path}: key name '{name}' is not UPPER_SNAKE_CASE")
            continue
        if kind == "key" and name in BUILD_KEYS:
            problems.append(f"{path}: key {name} is a build key; the build sets it, no env file")
            continue
        if kind == "family" and not FAMILY_NAME.fullmatch(name):
            problems.append(f"{path}: family name '{name}' is not UPPER_SNAKE_CASE with one <PART>")
            continue
        if not isinstance(entry, dict):
            problems.append(f"{path}: {kind} {name} must be a table")
            continue
        problems.extend(
            f"{path}: {kind} {name}: unknown field '{unknown}'"
            for unknown in entry
            if unknown not in fields
        )
        declared = into.setdefault(name, _Declared(path, {}))
        for field_name in fields:
            if field_name not in entry:
                continue
            problem = _field_problem(field_name, entry[field_name])
            if problem is None:
                declared.fields[field_name] = entry[field_name]
            elif problem.startswith(": "):
                problems.append(f"{path}: {kind} {name}: field '{field_name}'{problem}")
            else:
                problems.append(f"{path}: {kind} {name}: field '{field_name}' {problem}")


def _add_file(
    path: str,
    document: dict[str, Any],
    keys: dict[str, _Declared],
    families: dict[str, _Declared],
    environments: dict[str, dict[str, tuple[str, object]]],
    problems: list[str],
) -> None:
    """Adds the keys, families and values of one file. Shape problems go to `problems`."""
    problems.extend(
        f"{path}: unknown top-level table '{table}'" for table in document if table not in TABLES
    )
    _add_entries(path, "key", document.get("keys", {}), keys, problems)
    _add_entries(path, "family", document.get("families", {}), families, problems)
    environment_tables = document.get("environments", {})
    if not isinstance(environment_tables, dict):
        problems.append(f"{path}: 'environments' must be a table")
        environment_tables = {}
    for environment, values in environment_tables.items():
        if not NAME.fullmatch(environment):
            problems.append(f"{path}: environment name '{environment}' must match [a-z][a-z0-9_-]*")
            continue
        if not isinstance(values, dict):
            problems.append(
                f"{path}: environment '{environment}' must be a table of KEY = \"value\""
            )
            continue
        merged = environments.setdefault(environment, {})
        for key, value in values.items():
            merged[key] = (path, value)


def _finish_entry(
    kind: str, name: str, declared: _Declared, problems: list[str]
) -> dict[str, Any] | None:
    """Checks the merged fields of one key or family. None when a required field is missing."""
    path, fields = declared.path, declared.fields
    missing = [f for f in REQUIRED_FIELDS if f not in fields]
    problems.extend(f"{path}: {kind} {name}: missing field '{f}'" for f in missing)
    type_, enum, default = fields.get("type"), fields.get("enum"), fields.get("default")
    if type_ == "enum" and not enum:
        problems.append(f"{path}: {kind} {name}: type 'enum' needs a non-empty 'enum' list")
    elif type_ is not None and type_ != "enum" and enum is not None:
        problems.append(f"{path}: {kind} {name}: field 'enum' is set but the type is '{type_}'")
    elif type_ is not None:
        problems.extend(
            f"{path}: {kind} {name}: {value_field} does not match type '{type_}'"
            for value_field in ("default", "example")
            if value_field in fields and not _matches_type(type_, enum, fields[value_field])
        )
    if fields.get("required") is True and fields.get("launcher") is True:
        problems.append(
            f"{path}: {kind} {name}: 'required' and 'launcher' cannot both be true:"
            " no env file holds a launcher key"
        )
    if missing:
        return None
    return {
        "type": cast(EnvKeyType, type_),
        "secret": fields["secret"],
        "required": fields.get("required", False),
        "summary": fields["summary"],
        "block": fields["block"],
        "default": default,
        "enum": list(enum) if enum is not None else None,
        "apps": list(fields["apps"]) if "apps" in fields else None,
        "scope": cast(EnvKeyScope, fields["scope"]) if "scope" in fields else None,
        "example": fields.get("example"),
        "launcher": fields.get("launcher"),
        "environments": list(fields["environments"]) if "environments" in fields else None,
    }


def _expand_families(
    keys: list[EnvKey], families: list[EnvFamily], environments: dict[str, dict[str, str]]
) -> list[EnvKey]:
    """Puts the known members of each family after the last key of its block, sorted by name."""
    out = list(keys)
    taken = {key.name for key in keys}
    for family in families:
        names = {family_key(family.name, part) for part in family.members}
        for values in environments.values():
            names.update(n for n in values if family_member(family.name, n) is not None)
        members = [_member_key(family, n) for n in sorted(names) if n not in taken]
        taken.update(m.name for m in members)
        at = max((i for i, key in enumerate(out) if key.block == family.block), default=-1)
        if at == -1:
            out.extend(members)
        else:
            out[at + 1 : at + 1] = members
    return out


def _finish(
    keys: dict[str, _Declared],
    families: dict[str, _Declared],
    environments: dict[str, dict[str, tuple[str, object]]],
    problems: list[str],
) -> EnvRegistry:
    """Checks the merged keys, families and values. A problem names the file that set it."""
    registry = EnvRegistry()
    declared_keys: list[EnvKey] = []
    for name, declared in keys.items():
        entry = _finish_entry("key", name, declared, problems)
        if entry is not None:
            declared_keys.append(EnvKey(name=name, **entry))
    for name, declared in families.items():
        entry = _finish_entry("family", name, declared, problems)
        if entry is not None:
            members = list(declared.fields.get("members", []))
            registry.families.append(EnvFamily(name=name, **entry, members=members))
    for environment, values in environments.items():
        out: dict[str, str] = {}
        for name, (path, value) in values.items():
            where = f"{path}: environment '{environment}'"
            declared_entry = keys.get(name)
            if declared_entry is None:
                family = next((f for f in families if family_member(f, name) is not None), None)
                declared_entry = families.get(family) if family is not None else None
            if declared_entry is None:
                problems.append(f"{where}: key {name} is not declared in any env.toml")
            elif environment not in declared_entry.fields.get("environments", [environment]):
                problems.append(
                    f"{where}: key {name}: its 'environments' list leaves out this environment"
                )
            elif not isinstance(value, str):
                problems.append(f"{where}: key {name}: value must be a string")
            elif "\n" in value or "\r" in value:
                problems.append(f"{where}: key {name}: value must be one line")
            elif "type" in declared_entry.fields and not _matches_type(
                declared_entry.fields["type"], declared_entry.fields.get("enum"), value
            ):
                type_name = declared_entry.fields["type"]
                problems.append(f"{where}: key {name}: value does not match type '{type_name}'")
            else:
                out[name] = value
        registry.environments[environment] = out
    registry.keys = _expand_families(declared_keys, registry.families, registry.environments)
    return registry


def load_env_registry(paths: Sequence[str | PathLike[str]]) -> EnvRegistry:
    """Merges env.toml files in order: module files first, the project file last.

    A later file overrides single fields of a key or a family and single values of an
    environment.
    Raises EnvRegistryError with every problem.
    """
    keys: dict[str, _Declared] = {}
    families: dict[str, _Declared] = {}
    environments: dict[str, dict[str, tuple[str, object]]] = {}
    problems: list[str] = []
    cause: OSError | None = None
    for raw_path in paths:
        path = str(raw_path)
        try:
            with open(path, "rb") as handle:
                data = handle.read()
        except OSError as error:
            problems.append(f"{path}: cannot read the file")
            cause = cause or error
            continue
        try:
            document = tomllib.loads(data.decode("utf-8"))
        except (tomllib.TOMLDecodeError, UnicodeDecodeError) as error:
            position = TOML_POSITION.search(str(error))
            where = (
                f"line {position[1]}, column {position[2]}"
                if position
                else "the end of the document"
            )
            problems.append(f"{path}: not valid TOML: {where}")
            continue
        _add_file(path, document, keys, families, environments, problems)
    if problems:
        raise EnvRegistryError(problems) from cause
    registry = _finish(keys, families, environments, problems)
    if problems:
        raise EnvRegistryError(problems)
    return registry


def slice_env(registry: EnvRegistry, app: str, values: Mapping[str, str]) -> dict[str, str]:
    """The values that `app` gets, in registry order, then the unlisted family members, sorted.

    A family member that no `members` list names, such as BOT_TOKEN_EAST, comes after the
    registry keys. A key without `apps` goes to every app. A key of scope `tool` goes to no app.
    A value whose key the registry does not declare, as a key or as a family member, is dropped.
    Missing values are not filled from defaults: the config layer applies defaults.
    """

    def reaches(key: EnvKey) -> bool:
        return key.scope != "tool" and (key.apps is None or app in key.apps)

    sliced = {
        key.name: values[key.name] for key in registry.keys if reaches(key) and key.name in values
    }
    listed = {key.name for key in registry.keys}
    for name in sorted(n for n in values if n not in listed):
        key = declared_key(registry, name)
        if key is None or key.family is None or not reaches(key):
            continue
        sliced[name] = values[name]
    return sliced
