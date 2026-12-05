"""Key templates, the generation suffix and presign rules (contracts/storage-keys.schema.json).

The TS module ``services/keys.mts`` gives the same results. ``tests/fixtures/keys.json`` holds the
cases that both sides run.
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Literal

from launchwright.kernel import LaunchwrightError
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

TEMPLATE_NAME_PATTERN = r"^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$"
TEMPLATE_PATTERN = (
    r"^(\{[a-z][A-Za-z0-9_]*\}|\.?[A-Za-z0-9][A-Za-z0-9._=-]*)"
    r"(/(\{[a-z][A-Za-z0-9_]*\}|\.?[A-Za-z0-9][A-Za-z0-9._=-]*))*$"
)
TENANT_TEMPLATE_PATTERN = r"^\{tenant\}(/|$)"
"""A private template of tenant scope must match this: it starts with ``{tenant}``."""
KEY_PATTERN = r"^\.?[A-Za-z0-9_=-][A-Za-z0-9._=-]*(/\.?[A-Za-z0-9_=-][A-Za-z0-9._=-]*)*$"
KEY_NOT_PATTERN = r"\.g0[0-9]*(\.|/|$)"
CONTENT_TYPE_PATTERN = r"^[a-z]+/[a-z0-9.+*-]+$"

KEY_VARIABLES = ("tenant", "module", "id")
"""The placeholders of the common templates. A template may use any other ``{name}``."""
DEFAULT_MAX_TTL = {"GET": 3600, "PUT": 900}
MAX_EXPIRES_IN = 604800

_SEGMENT = re.compile(r"^\.?[A-Za-z0-9_=-][A-Za-z0-9._=-]*$")
_KEY = re.compile(KEY_PATTERN)
_KEY_NOT = re.compile(KEY_NOT_PATTERN)
_TEMPLATE = re.compile(TEMPLATE_PATTERN)
_TENANT_TEMPLATE = re.compile(TENANT_TEMPLATE_PATTERN)
_TEMPLATE_NAME = re.compile(TEMPLATE_NAME_PATTERN)
_PLACEHOLDER = re.compile(r"^\{([a-z][A-Za-z0-9_]*)\}$")
_GENERATION = re.compile(r"^\.g[1-9][0-9]*$")

Method = Literal["GET", "PUT"]


class PresignRule(BaseModel):
    """The rule of one method: the longest life and, for a PUT, the size and content types."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    max_ttl_seconds: int = Field(alias="maxTtlSeconds", ge=1, le=MAX_EXPIRES_IN, strict=True)
    max_bytes: int | None = Field(default=None, alias="maxBytes", ge=1, strict=True)
    content_types: list[str] | None = Field(default=None, alias="contentTypes")

    @field_validator("content_types")
    @classmethod
    def _content_types(cls, value: list[str] | None) -> list[str] | None:
        for item in value or []:
            if not re.match(CONTENT_TYPE_PATTERN, item):
                raise ValueError(f"'{item}' is not a content type pattern")
        return value


class PresignRules(BaseModel):
    model_config = ConfigDict(extra="forbid")

    get: PresignRule | None = None
    put: PresignRule | None = None


class KeyTemplate(BaseModel):
    """One template of ``contracts/storage-keys.schema.json`` (``$defs.template``)."""

    model_config = ConfigDict(extra="forbid")

    template: str
    generation: bool | None = None
    visibility: Literal["public", "private"]
    scope: Literal["tenant", "global"] | None = None
    """``global``: the key belongs to no tenant, so a private template needs no ``{tenant}``."""
    presign: PresignRules | None = None

    @field_validator("template")
    @classmethod
    def _template(cls, value: str) -> str:
        if not _TEMPLATE.match(value):
            raise ValueError(f"'{value}' is not a valid key template")
        return value

    @model_validator(mode="after")
    def _private_starts_with_tenant(self) -> KeyTemplate:
        if (
            self.visibility == "private"
            and self.scope != "global"
            and not _TENANT_TEMPLATE.match(self.template)
        ):
            raise ValueError(
                "a private template starts with {tenant}, so a key never crosses a tenant."
                ' Set scope "global" for a key of no tenant.'
            )
        return self


def check_template_names(templates: Mapping[str, KeyTemplate]) -> None:
    """Raise ``ValueError`` for a template name that breaks the contract."""
    for name in templates:
        if not _TEMPLATE_NAME.match(name):
            raise ValueError(f"'{name}' is not a valid template name")


def assert_key(key: str) -> str:
    """Raise ``storage.key.invalid`` when ``key`` breaks the key rule of the contract."""
    if not _KEY.match(key) or _KEY_NOT.search(key):
        raise LaunchwrightError(
            "storage.key.invalid", f"'{key}' is not a valid storage key", context={"key": key}
        )
    return key


def assert_prefix(prefix: str, *, non_empty: bool = False) -> str:
    """Raise unless ``prefix`` can start a valid key. ``non_empty`` refuses an empty prefix."""
    if prefix == "":
        if non_empty:
            raise LaunchwrightError(
                "storage.prefix.empty",
                "An empty prefix selects every object. Give a prefix.",
                context={"prefix": prefix},
            )
        return prefix
    body = prefix[:-1] if prefix.endswith("/") else prefix
    if not _KEY.match(body):
        raise LaunchwrightError(
            "storage.key.invalid",
            f"'{prefix}' is not a valid key prefix",
            context={"prefix": prefix},
        )
    return prefix


def config_prefix(value: str, under: str = "") -> str:
    """A key prefix of a config value, without its last ``/``. Raise ``ValueError`` (a pydantic
    field error) unless ``<prefix>/<under>`` can start a valid key."""
    body = value.rstrip("/")
    try:
        assert_prefix(f"{body}/{under}", non_empty=True)
    except LaunchwrightError as error:
        raise ValueError(f"'{value}' is not a valid storage key prefix") from error
    return body


def assert_expires_in(expires_in: int) -> int:
    """Raise ``storage.presign.expires`` unless ``expires_in`` is an integer from 1 to 604800."""
    if (
        isinstance(expires_in, bool)
        or not isinstance(expires_in, int)
        or not 1 <= expires_in <= MAX_EXPIRES_IN
    ):
        raise LaunchwrightError(
            "storage.presign.expires",
            f"expires_in must be an integer from 1 to {MAX_EXPIRES_IN} seconds, not {expires_in}",
            context={"expires_in": expires_in},
        )
    return expires_in


def with_generation(key: str, n: int) -> str:
    """Add ``.g<n>`` before the last extension of the last segment. An old suffix is replaced."""
    assert_key(key)
    if isinstance(n, bool) or not isinstance(n, int) or n < 1:
        raise LaunchwrightError(
            "storage.key.generation",
            f"A generation is an integer of 1 or more, not {n}",
            context={"key": key, "generation": n},
        )
    cut = key.rfind("/") + 1
    directory, segment = key[:cut], key[cut:]
    dot = segment.rfind(".")
    stem = segment[:dot] if dot > 0 else segment
    # `poster.g2` has a generation and no extension.
    ext = segment[dot:] if dot > 0 and not _GENERATION.match(segment[dot:]) else ""
    old = stem.rfind(".")
    if old > 0 and _GENERATION.match(stem[old:]):
        stem = stem[:old]
    return assert_key(f"{directory}{stem}.g{n}{ext}")


def storage_key(
    template: str | KeyTemplate,
    variables: Mapping[str, str | int],
    *,
    generation: int | None = None,
) -> str:
    """Make a key from a template and the values of its placeholders.

    A placeholder is any ``{name}`` of the template, such as ``{tenant}`` or ``{day}``. Each value
    follows the segment rule of a key: letters, digits, ``.``, ``_``, ``-`` and ``=``, with at
    most one leading dot.

    A variable that the template does not use, or a placeholder without a value, raises.
    A template with ``generation: true`` needs ``generation``; one without it refuses it.
    """
    definition = template if isinstance(template, KeyTemplate) else None
    text = template.template if isinstance(template, KeyTemplate) else template
    if not _TEMPLATE.match(text):
        raise LaunchwrightError(
            "storage.template.invalid",
            f"'{text}' is not a valid key template",
            context={"template": text},
        )
    segments = text.split("/")
    used = [m.group(1) for s in segments if (m := _PLACEHOLDER.match(s))]
    for name in variables:
        if name not in used:
            uses = ", ".join(f"{{{u}}}" for u in dict.fromkeys(used)) or "none"
            raise LaunchwrightError(
                "storage.key.unknown_variable",
                f"Template '{text}' has no placeholder {{{name}}}. It uses: {uses}.",
                context={"template": text, "variable": name},
            )
    parts: list[str] = []
    for segment in segments:
        match = _PLACEHOLDER.match(segment)
        if match is None:
            parts.append(segment)
            continue
        name = match.group(1)
        if name not in variables:
            raise LaunchwrightError(
                "storage.key.missing_variable",
                f"Template '{text}' needs a value for {{{name}}}",
                context={"template": text, "variable": name},
            )
        value = str(variables[name])
        if not _SEGMENT.match(value):
            raise LaunchwrightError(
                "storage.key.invalid_value",
                f"The value of {{{name}}} must be letters, digits, dot, underscore, dash or "
                '"=", with at most one leading dot',
                context={"template": text, "variable": name},
            )
        parts.append(value)
    key = assert_key("/".join(parts))
    wants_generation = definition is not None and definition.generation is True
    if generation is None:
        if wants_generation:
            raise LaunchwrightError(
                "storage.key.generation",
                f"Template '{text}' is generation-keyed. Give a generation.",
                context={"template": text},
            )
        return key
    if definition is not None and not wants_generation:
        raise LaunchwrightError(
            "storage.key.generation",
            f"Template '{text}' is not generation-keyed",
            context={"template": text},
        )
    return with_generation(key, generation)


@dataclass(frozen=True)
class PresignRequest:
    """A presign request that the rules of a template check."""

    method: Method
    expires_in: int | None = None
    content_type: str | None = None
    content_length: int | None = None


def _matches_type(pattern: str, value: str) -> bool:
    if pattern == value:
        return True
    if "*" not in pattern:
        return False
    regex = "[^/]*".join(re.escape(part) for part in pattern.split("*"))
    return re.fullmatch(regex, value) is not None


def check_presign(definition: KeyTemplate, request: PresignRequest) -> int:
    """Check a request against the rules of a template and return the life of the URL.

    Raise ``storage.presign.refused`` for a request outside the rules.
    """
    rules = definition.presign
    rule = None if rules is None else (rules.get if request.method == "GET" else rules.put)
    maximum = rule.max_ttl_seconds if rule is not None else DEFAULT_MAX_TTL[request.method]

    def refuse(reason: str) -> LaunchwrightError:
        return LaunchwrightError(
            "storage.presign.refused",
            f"Presign {request.method} for '{definition.template}' refused: {reason}",
            context={"template": definition.template, "method": request.method},
        )

    expires_in = request.expires_in if request.expires_in is not None else maximum
    assert_expires_in(expires_in)
    if expires_in > maximum:
        raise refuse(f"expiresIn {expires_in} is more than {maximum} seconds")
    if request.method == "PUT" and rule is not None:
        if rule.content_types is not None:
            types = ", ".join(rule.content_types)
            if request.content_type is None:
                raise refuse(f"a content type is required ({types})")
            if not any(_matches_type(p, request.content_type) for p in rule.content_types):
                raise refuse(f"content type '{request.content_type}' is not one of {types}")
        if rule.max_bytes is not None:
            if request.content_length is None:
                raise refuse(f"a content length is required (at most {rule.max_bytes} bytes)")
            if request.content_length > rule.max_bytes:
                raise refuse(
                    f"content length {request.content_length} is more than {rule.max_bytes} bytes"
                )
    return expires_in
