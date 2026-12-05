"""The stored diff of an audit row. The TS side (``services/diff.mts``) gives the same result."""

from __future__ import annotations

import json
from collections.abc import Iterable
from datetime import UTC, date, datetime
from typing import Any
from uuid import UUID

from launchwright.kernel import LaunchwrightError
from launchwright.secrets import redact


def _default(value: Any) -> Any:
    if isinstance(value, datetime):
        if value.tzinfo is None:
            return value.isoformat()
        utc = value.astimezone(UTC)
        return utc.strftime("%Y-%m-%dT%H:%M:%S.") + f"{utc.microsecond // 1000:03d}Z"
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, UUID):
        return str(value)
    if isinstance(value, set | frozenset):
        return list(value)
    raise TypeError(f"type {type(value).__name__} is not JSON")


def to_json(value: Any) -> Any:
    """Return ``value`` as JSON data.

    An aware datetime is ISO text in UTC with milliseconds, as a TS ``Date`` gives it.
    A UUID is its text. ``None`` stays ``None``. Raises ``LaunchwrightError('audit.value.json')``
    for a value that is not JSON, for example a cycle.
    """
    try:
        return json.loads(json.dumps(value, default=_default, allow_nan=False))
    except (TypeError, ValueError) as error:
        raise LaunchwrightError(
            "audit.value.json", "An audit value cannot be stored as JSON."
        ) from error


def json_equal(a: Any, b: Any) -> bool:
    """Deep equality of two JSON values, as in TS: ``True`` is not ``1``.

    Key order does not count. Array order counts.
    """
    if isinstance(a, bool) or isinstance(b, bool):
        return type(a) is type(b) and a == b
    if isinstance(a, list) or isinstance(b, list):
        return (
            isinstance(a, list)
            and isinstance(b, list)
            and len(a) == len(b)
            and all(json_equal(x, y) for x, y in zip(a, b, strict=True))
        )
    if isinstance(a, dict) or isinstance(b, dict):
        return (
            isinstance(a, dict)
            and isinstance(b, dict)
            and a.keys() == b.keys()
            and all(json_equal(a[k], b[k]) for k in a)
        )
    return bool(a == b)


def changed_keys(before: Any, after: Any) -> tuple[Any, Any]:
    """The changed keys of ``before`` and ``after``.

    When both are objects, each side keeps only the top-level keys whose value differs: a
    removed key is only in ``before``, a new key only in ``after``. Otherwise each side stays whole.
    """
    if not isinstance(before, dict) or not isinstance(after, dict):
        return before, after
    b: dict[str, Any] = {}
    a: dict[str, Any] = {}
    for key in dict.fromkeys([*before, *after]):
        if key in before and key in after and json_equal(before[key], after[key]):
            continue
        if key in before:
            b[key] = before[key]
        if key in after:
            a[key] = after[key]
    return b, a


def stored_diff(
    before: Any, after: Any, keys: Iterable[str] = (), *, allow: Iterable[str] = ()
) -> tuple[Any, Any]:
    """What an audit row stores: the changed keys, then redaction.

    The diff comes first, so a changed secret shows as a change with the value ``[redacted]``.
    ``allow`` lists the keys that the word rule of ``redact`` does not redact.
    """
    extra = list(keys)
    allowed = list(allow)
    b, a = changed_keys(to_json(before), to_json(after))
    return redact(b, extra, allow=allowed), redact(a, extra, allow=allowed)
