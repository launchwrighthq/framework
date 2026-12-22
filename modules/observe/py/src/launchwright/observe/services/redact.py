"""Redaction of secret keys. Every driver calls it before it sends a record."""

from __future__ import annotations

import dataclasses
import re
import traceback
from collections.abc import Callable, Iterable, Mapping
from datetime import date, datetime
from typing import Any, NewType

from launchwright.kernel.key_words import RedactLists, redact_lists, secret_param

REDACT_TERMS: tuple[str, ...] = (
    "password",
    "passwd",
    "pwd",
    "secret",
    "token",
    "authorization",
    "auth",
    "bearer",
    "cookie",
    "credential",
    "credentials",
    "session",
    "signature",
    "dsn",
    "apikey",
    "api key",
    "private key",
    "access key",
    "secret key",
    "client key",
)
REDACTED = "[redacted]"

RedactWords = NewType("RedactWords", tuple[str, ...])
"""The terms that redaction hides before a driver sends a record. ``ObserveProvider`` provides
``REDACT_TERMS``; a project provider after it in the list provides its own."""

_CAMEL = re.compile(r"([a-z0-9])([A-Z])")
_ACRONYM = re.compile(r"([A-Z]+)([A-Z][a-z])")
_SPLIT = re.compile(r"[^a-z0-9]+")


def _words(key: str) -> list[str]:
    spaced = _ACRONYM.sub(r"\1 \2", _CAMEL.sub(r"\1 \2", key)).lower()
    return [w for w in _SPLIT.split(spaced) if w]


def secret_key_test(
    terms: Iterable[str] = REDACT_TERMS, allow: Iterable[str] = ()
) -> Callable[[str], bool]:
    """Return a test for secret keys. A key is secret when the words of one term are words of
    the key in a row.

    So ``apiToken``, ``client_secret`` and ``Authorization`` match, and ``inputTokens`` does not.
    A key of ``allow`` (whole key, any case) never matches. The TS side uses the same rule. The
    kernel logger (``key_matcher``) also matches the last word of a term with ``s``, so it hides
    ``inputTokens``, and it has other terms.
    """
    patterns = [p for p in (_words(t) for t in terms) if p]
    allowed = {a.lower() for a in allow}

    def test(key: str) -> bool:
        if key.lower() in allowed:
            return False
        ws = _words(key)
        return any(
            ws[i : i + len(p)] == p for p in patterns for i in range(len(ws) - len(p) + 1)
        )

    return test


_base: list[tuple[str, ...]] = [REDACT_TERMS]
_project: list[tuple[RedactLists, tuple[str, ...], Callable[[str], bool]]] = []


def use_redact_terms(terms: Iterable[str]) -> None:
    """Sets the terms that the default rule takes in place of ``REDACT_TERMS``. ``ObserveProvider``
    passes the provided ``RedactWords`` when it builds a manager, and ``REDACT_TERMS`` at close."""
    _base[0] = tuple(terms)


def _is_secret_default(key: str) -> bool:
    """The default rule: the terms of ``use_redact_terms`` and the project lists of
    ``secrets.redact``."""
    lists, base = redact_lists(), _base[0]
    if not _project or _project[0][0] is not lists or _project[0][1] is not base:
        _project[:] = [(lists, base, secret_key_test((*base, *lists.words), lists.allow))]
    return _project[0][2](key)


def is_secret_param(name: str) -> bool:
    """True for a URL parameter whose value an error event hides: a secret key of the default
    rule, or a name of ``SECRET_PARAMS`` of the kernel that ``secrets.redact.allow`` does not
    hold."""
    if _is_secret_default(name):
        return True
    return secret_param(name) and name.lower() not in {a.lower() for a in redact_lists().allow}


def _error(value: BaseException) -> dict[str, Any]:
    out: dict[str, Any] = {
        "name": type(value).__name__,
        "message": str(value),
        "stack": "".join(traceback.format_exception(value)),
    }
    if value.__cause__ is not None:
        out["cause"] = value.__cause__
    return out


def _as_mapping(value: Any) -> Mapping[str, Any] | None:
    """The fields of a dataclass or a pydantic model, or None for any other object.

    Plain objects stay opaque (``str()``), so an arbitrary ``__dict__`` never reaches a log.
    A dataclass field with ``repr=False`` counts as secret. Pydantic dumps in JSON mode, so a
    ``SecretStr`` stays masked.
    """
    if dataclasses.is_dataclass(value) and not isinstance(value, type):
        return {
            f.name: REDACTED if not f.repr else getattr(value, f.name)
            for f in dataclasses.fields(value)
        }
    dump = getattr(value, "model_dump", None)
    if callable(dump):
        dumped = dump(mode="json")
        return dumped if isinstance(dumped, Mapping) else None
    return None


def _pair_value(item: Any, is_secret: Callable[[str], bool]) -> bool:
    """True for a ``(name, value)`` pair whose name is secret, such as a header list entry."""
    return (
        isinstance(item, tuple | list)
        and len(item) == 2
        and isinstance(item[0], str)
        and is_secret(item[0])
    )


MAX_DEPTH = 12
MAX_NODES = 5000


def _clean(
    value: Any, is_secret: Callable[[str], bool], path: set[int], budget: list[int], depth: int = 0
) -> Any:
    if isinstance(value, datetime | date):
        return value.isoformat()
    if isinstance(value, str | int | float | bool) or value is None:
        return value
    budget[0] -= 1
    if depth > MAX_DEPTH or budget[0] < 0:
        return "[truncated]"
    key = id(value)
    if key in path:
        return "[circular]"
    path.add(key)
    try:
        if isinstance(value, BaseException):
            value = _error(value)
        if isinstance(value, Mapping):
            return {
                str(k): REDACTED
                if is_secret(str(k))
                else _clean(v, is_secret, path, budget, depth + 1)
                for k, v in value.items()
            }
        if isinstance(value, list | tuple | set | frozenset):
            return [
                [item[0], REDACTED]
                if _pair_value(item, is_secret)
                else _clean(item, is_secret, path, budget, depth + 1)
                for item in value
            ]
        mapping = _as_mapping(value)
        if mapping is not None:
            return {
                str(k): REDACTED
                if is_secret(str(k))
                else _clean(v, is_secret, path, budget, depth + 1)
                for k, v in mapping.items()
            }
        return str(value)
    finally:
        # ``path`` holds the current path only, so an object that appears twice side by side stays.
        path.discard(key)


# ``key=value`` or ``key: value`` in text. The key starts a word and may stand in quotes. The
# value is a quoted string, or a run of characters up to a space, a quote, ``,``, ``;`` or ``&``,
# with an optional ``Bearer`` or ``Basic`` scheme. A match holds the key and the separator only,
# so the value of a plain key is searched again. The TS twin uses the same pattern.
_PAIR = re.compile(
    r"(?<![A-Za-z0-9_.-])(?P<q>[\"']?)(?P<key>[A-Za-z][A-Za-z0-9_.-]*)(?P=q)(?P<sep>\s*[:=]\s*)"
    r"(?=(?P<value>\"[^\"]*\"|'[^']*'|(?:(?:[Bb]earer|[Bb]asic)\s+)?[^\s\"',;&]+))"
)


def redact_text(text: str, terms: Iterable[str] | None = None) -> str:
    """Return ``text`` with the value of each ``key=value`` or ``key: value`` pair replaced when
    the key is secret by the rule of ``secret_key_test``. A quoted value keeps its quotes.
    Without ``terms``, the rule takes ``REDACT_TERMS`` and the project lists of ``secrets.redact``.
    """
    test = secret_key_test(terms) if terms is not None else _is_secret_default
    out: list[str] = []
    pos = 0
    while (match := _PAIR.search(text, pos)) is not None:
        out.append(text[pos : match.end()])
        pos = match.end()
        if test(match["key"]):
            value = match["value"]
            quote = value[0] if value[0] in "\"'" else ""
            out.append(f"{quote}{REDACTED}{quote}")
            pos += len(value)
    out.append(text[pos:])
    return "".join(out)


def redact(value: Any, terms: Iterable[str] | None = None) -> Any:
    """Return a deep copy of ``value`` with the value of each secret key replaced.

    An exception becomes a mapping with ``name``, ``message``, ``stack`` and ``cause``. A date
    becomes an ISO 8601 string. Any other object becomes its ``str()``. A cycle becomes
    ``[circular]``. Without ``terms``, the rule takes ``REDACT_TERMS`` and the project lists of
    ``secrets.redact``.
    """
    test = secret_key_test(terms) if terms is not None else _is_secret_default
    return _clean(value, test, set(), [MAX_NODES])
