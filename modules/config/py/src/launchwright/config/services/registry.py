"""The Python config registry: the keys of the config document, keys that Python code declares,
and key families.

A key family is one entry for many keys. Its key holds ``{name}`` or ``prefix_{name}``
segments, for example ``proxy.share.{provider}`` or ``recipe.auto_{channel}``. The key
``proxy.share.webshare`` belongs to it and uses its schema, default, summary and scopes. TS and
Python both declare families, and the config document holds each one under its pattern.
"""

from __future__ import annotations

import re
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass, field, replace
from typing import Any

from jsonschema import Draft202012Validator
from jsonschema.exceptions import SchemaError, best_match
from launchwright.kernel import LaunchwrightError, message_of

#: The scopes that every project has. Every key takes ``global`` and ``machine`` rows. A key takes
#: ``environment`` and ``tenant`` rows when it names them. A custom scope is a name that the
#: settings ``config.scopes`` declare, for example ``account``.
BUILTIN_SCOPES = ("global", "environment", "tenant", "machine")

KEY_PATTERN = re.compile(r"^[a-z][a-z0-9_-]*(\.[a-z][a-z0-9_]*)+$")
FAMILY_PATTERN = re.compile(
    r"^[a-z][a-z0-9_-]*(\.([a-z][a-z0-9_]*|([a-z][a-z0-9_]*_)?\{[a-z][a-z0-9_]*\}))+$"
)
SCOPE_NAME = re.compile(r"^[a-z][a-z0-9_]*$")
#: The text that one ``{name}`` segment of a family matches.
FAMILY_PART = re.compile(r"^[a-z0-9][a-z0-9_-]*$")
#: One family segment: ``{name}`` or ``prefix_{name}``.
_PART_SEGMENT = re.compile(r"^([a-z][a-z0-9_]*_)?\{([a-z][a-z0-9_]*)\}$")


Fallback = Callable[[str], Any]
"""Gives the value of a key when no row applies. It takes the key, a member key for a family."""

ProductCheck = Callable[[Any], object]
"""Checks a value that passed the JSON Schema. A ``ValueError`` refuses it with its message."""

MERGES = ("min", "max")
"""The values of ``merge``: a read takes the least or the greatest value across the scopes."""

_NUMBER_TYPES = {"integer", "number"}


@dataclass(frozen=True)
class ConfigDocEntry:
    """One key, or one key family, of the registry.

    ``scope`` is the scope of the document (``global`` or ``tenant``). ``scopes`` are the scopes
    besides ``global`` and ``machine`` where the key takes a row, for example
    ``("account", "group")``. ``family`` is true for a key with ``{name}`` segments. ``parts``
    gives the allowed values of some family parts. ``defaults`` gives the default of some member
    keys of a family. ``merge`` (``min`` or ``max``) makes a read take the least or the greatest
    value of the rows that apply. ``fallback`` and ``product_check`` come from Python code only:
    the config document holds neither.
    """

    key: str
    module: str
    scope: str
    schema: dict[str, Any]
    default: Any
    has_default: bool
    summary: str
    restart: bool
    validator: Draft202012Validator = field(repr=False, compare=False)
    scopes: tuple[str, ...] = ()
    family: bool = False
    parts: Mapping[str, tuple[str, ...]] = field(default_factory=dict)
    defaults: Mapping[str, Any] = field(default_factory=dict)
    merge: str | None = None
    fallback: Fallback | None = field(default=None, repr=False, compare=False)
    product_check: ProductCheck | None = field(default=None, repr=False, compare=False)

    def check(self, value: Any) -> str | None:
        """The error of ``value`` against the schema, then the product check, or None."""
        error = best_match(self.validator.iter_errors(value))
        if error is not None:
            where = ".".join(str(p) for p in error.absolute_path)
            return f"{where}: {error.message}" if where else str(error.message)
        if self.product_check is None:
            return None
        try:
            self.product_check(value)
        except ValueError as refused:
            return message_of(refused)
        return None

    def default_for(self, key: str) -> Any:
        """The value of ``key`` when no row applies: the fallback, else the default of the member
        key, else the default.

        Raise ``config.fallback.invalid`` when the fallback gives a value that fails the check.
        """
        if self.fallback is None:
            return self.defaults.get(key, self.default)
        value = self.fallback(key)
        problem = self.check(value)
        if problem is not None:
            raise LaunchwrightError(
                "config.fallback.invalid",
                f'The fallback of config key "{key}" gives an invalid value: {problem}',
                context={"key": key},
            )
        return value

    def takes(self, scope: str) -> bool:
        """True when a row of ``scope`` can override this key."""
        return scope in ("global", "machine") or scope in self.scopes


def _registry_error(code: str, message: str, key: str) -> LaunchwrightError:
    return LaunchwrightError(code, message, context={"key": key})


def config_key(
    key: str,
    schema: Mapping[str, Any],
    summary: str,
    *,
    default: Any = None,
    scopes: Iterable[str] = (),
    restart: bool = False,
    fallback: Fallback | None = None,
    check: ProductCheck | None = None,
    parts: Mapping[str, Iterable[str]] | None = None,
    defaults: Mapping[str, Any] | None = None,
    merge: str | None = None,
) -> ConfigDocEntry:
    """Declare a key or a key family in Python code.

    ``scopes`` names the scopes besides ``global`` and ``machine``: ``environment``, ``tenant``
    or custom scope names. ``fallback(key)`` gives the value when no row applies, in place of
    ``default``.
    ``check(value)`` runs after the JSON Schema and refuses a value with a ``ValueError``.
    ``parts`` gives the allowed values of a family part, for example
    ``{"provider": ("webshare", "iproyal")}``. ``defaults`` gives the default of some member keys
    of a family, for example ``{"proxy.share.webshare": 30}``. ``merge="min"`` or ``"max"`` makes
    a read of a number key take the least or the greatest value of the rows that apply. Raise
    ``config.registry.*`` for a bad key, a bad schema, a default that fails the schema or the
    check, an empty summary, a bad scope name, bad parts, bad defaults or a bad merge.
    """
    family = "{" in key
    if not (FAMILY_PATTERN if family else KEY_PATTERN).match(key):
        raise _registry_error(
            "config.registry.key",
            f'Config key "{key}" must be <module>.<name> in lower case with "_", '
            "and a family segment is {name} or prefix_{name}",
            key,
        )
    if not summary.strip() or "\n" in summary or "\r" in summary:
        raise _registry_error(
            "config.registry.summary", f'Config key "{key}" needs a one-line summary', key
        )
    chosen = tuple(scopes)
    for scope in chosen:
        if not SCOPE_NAME.match(scope) or scope in ("global", "machine"):
            raise _registry_error(
                "config.registry.scope",
                f'Config key "{key}" has the scope "{scope}". '
                'Use "environment", "tenant" or a custom scope name',
                key,
            )
    try:
        Draft202012Validator.check_schema(dict(schema))
    except SchemaError as error:
        raise _registry_error(
            "config.registry.type", f'Config key "{key}" has an invalid schema', key
        ) from error
    entry = ConfigDocEntry(
        key=key,
        module=key.split(".", 1)[0],
        scope="tenant" if "tenant" in chosen else "global",
        schema=dict(schema),
        default=default,
        has_default=True,
        summary=summary.strip(),
        restart=restart,
        validator=Draft202012Validator(dict(schema)),
        scopes=chosen,
        family=family,
        parts=family_parts_of(key, parts or {}),
        defaults=dict(defaults or {}),
        merge=merge,
        fallback=fallback,
        product_check=check,
    )
    problem = entry.check(default)
    if problem is not None:
        raise _registry_error(
            "config.registry.default",
            f'The default of config key "{key}" fails its own schema: {problem}',
            key,
        )
    return checked_options(entry)


def checked_options(entry: ConfigDocEntry) -> ConfigDocEntry:
    """``entry`` with its member defaults sorted by key.

    Raise ``config.registry.defaults`` for a member default of a plain key, of a key that is not a
    member, or that fails the checks. Raise ``config.registry.merge`` for a ``merge`` other than
    ``min`` and ``max``, or on a key whose schema allows a value that is not a number.
    """
    if entry.merge is not None and (entry.merge not in MERGES or not _numbers_only(entry.schema)):
        raise _registry_error(
            "config.registry.merge",
            f'Config key "{entry.key}" has merge "{entry.merge}". Use "min" or "max" on a key '
            'whose schema type is "integer" or "number"',
            entry.key,
        )
    regex = _family_regex(entry) if entry.family else None
    for member, value in entry.defaults.items():
        problem = entry.check(value)
        if regex is None or not regex.match(member) or problem is not None:
            raise _registry_error(
                "config.registry.defaults",
                f'Config key "{entry.key}" gives a default to "{member}". Name a member key of '
                f"the family and give a value that passes its checks: {problem or 'not a member'}",
                entry.key,
            )
    return replace(entry, defaults=dict(sorted(entry.defaults.items())))


def _numbers_only(schema: Mapping[str, Any]) -> bool:
    kind = schema.get("type")
    kinds = {kind} if isinstance(kind, str) else set(kind or ())
    return bool(kinds) and kinds <= _NUMBER_TYPES


def family_parts_of(key: str, parts: Mapping[str, Iterable[str]]) -> dict[str, tuple[str, ...]]:
    """The allowed values of each named part of family ``key``, sorted.

    Raise ``config.registry.parts`` for a name that is not a part of the key, an empty list or a
    value that a part cannot hold.
    """
    names = {m.group(2) for s in key.split(".") if (m := _PART_SEGMENT.match(s))}
    out: dict[str, tuple[str, ...]] = {}
    for name, values in parts.items():
        allowed = tuple(sorted(set(values)))
        if name not in names or not allowed or not all(FAMILY_PART.match(v) for v in allowed):
            raise _registry_error(
                "config.registry.parts",
                f'Config key "{key}" restricts the part "{name}". Name a part of the key and '
                "give one or more lower-case values",
                key,
            )
        out[name] = allowed
    return dict(sorted(out.items()))


def with_code_keys(
    document: Mapping[str, ConfigDocEntry], code: Iterable[ConfigDocEntry]
) -> ConfigRegistry:
    """The registry of the document entries and the entries that Python code declares.

    A code entry whose key the document holds merges with the document entry. The code entry
    gives ``fallback``, ``check`` and, when it sets them, ``parts``, ``defaults`` and ``merge``.
    The document gives the rest.
    Raise ``config.registry.mismatch`` when the two schemas differ, ``config.registry.default``
    when the document default fails the code check, and ``config.registry.duplicate`` for one key
    twice in ``code``.
    """
    entries = dict(document)
    added: list[ConfigDocEntry] = []
    merged: set[str] = set()
    for entry in code:
        found = entries.get(entry.key)
        if found is None or entry.key in merged:
            added.append(entry)
            continue
        entries[entry.key] = _merged(found, entry)
        merged.add(entry.key)
    return ConfigRegistry(entries.values()).add(*added)


def _merged(found: ConfigDocEntry, code: ConfigDocEntry) -> ConfigDocEntry:
    if code.schema != found.schema:
        raise _registry_error(
            "config.registry.mismatch",
            f'Config key "{code.key}" has one schema in Python code and another in the config '
            "document. Run lw config export, or make the two schemas the same",
            code.key,
        )
    entry = replace(
        found,
        fallback=code.fallback,
        product_check=code.product_check,
        parts=code.parts or found.parts,
        defaults=code.defaults or found.defaults,
        merge=code.merge or found.merge,
    )
    problem = entry.check(entry.default) if entry.has_default else None
    if problem is not None:
        raise _registry_error(
            "config.registry.default",
            f'The document default of config key "{code.key}" fails the Python check: {problem}',
            code.key,
        )
    return checked_options(entry)


def family_key(pattern: str, **parts: str) -> str:
    """The key of one member of a family: ``family_key("proxy.share.{provider}",
    provider="webshare")`` gives ``proxy.share.webshare``. Raise ``config.family.part`` for a
    missing or bad part."""
    out = []
    for segment in pattern.split("."):
        found = _PART_SEGMENT.match(segment)
        if found is None:
            out.append(segment)
            continue
        name = found.group(2)
        value = parts.get(name)
        if value is None or not FAMILY_PART.match(value):
            raise _registry_error(
                "config.family.part",
                f'The family "{pattern}" needs the part "{name}" in lower case',
                pattern,
            )
        out.append((found.group(1) or "") + value)
    return ".".join(out)


def _family_regex(entry: ConfigDocEntry) -> re.Pattern[str]:
    """The regex of the member keys of a family. A restricted part matches its values only."""
    segments = []
    for segment in entry.key.split("."):
        found = _PART_SEGMENT.match(segment)
        if found is None:
            segments.append(re.escape(segment))
            continue
        allowed = entry.parts.get(found.group(2))
        part = "|".join(map(re.escape, allowed)) if allowed else "[a-z0-9][a-z0-9_-]*"
        segments.append(re.escape(found.group(1) or "") + f"({part})")
    return re.compile("^" + r"\.".join(segments) + "$")


class ConfigRegistry:
    """The keys and key families that a reader knows. ``entry(key)`` finds a family member."""

    def __init__(self, entries: Iterable[ConfigDocEntry] = ()) -> None:
        self._keys: dict[str, ConfigDocEntry] = {}
        self._families: list[tuple[re.Pattern[str], ConfigDocEntry]] = []
        self.add(*entries)

    def add(self, *entries: ConfigDocEntry) -> ConfigRegistry:
        """Add entries. A key or family in the registry already raises
        ``config.registry.duplicate``."""
        for entry in entries:
            known = entry.key in self._keys or any(f.key == entry.key for _, f in self._families)
            if known:
                raise _registry_error(
                    "config.registry.duplicate",
                    f'Config key "{entry.key}" is in the registry twice',
                    entry.key,
                )
            if entry.family:
                self._families.append((_family_regex(entry), entry))
            else:
                self._keys[entry.key] = entry
        return self

    @property
    def keys(self) -> Mapping[str, ConfigDocEntry]:
        """The plain keys, without the families."""
        return self._keys

    @property
    def families(self) -> list[ConfigDocEntry]:
        return [entry for _, entry in self._families]

    def find(self, key: str) -> ConfigDocEntry | None:
        """The entry of a key or of the family that holds it, or None."""
        found = self._keys.get(key)
        if found is not None:
            return found
        for regex, entry in self._families:
            if regex.match(key):
                return entry
        return None

    def entry(self, key: str) -> ConfigDocEntry:
        """Like ``find``, but an unknown key raises ``config.key.unknown``."""
        found = self.find(key)
        if found is None:
            raise LaunchwrightError(
                "config.key.unknown", f'Unknown config key "{key}".', context={"key": key}
            )
        return found
