"""JSON encoding and argument checks that every cache driver shares."""

import json
from typing import Any

from launchwright.kernel import LaunchwrightError


def encode(value: Any) -> str:
    """Encode a value as compact JSON, the same text that TS ``JSON.stringify`` writes.

    Raise ``cache.invalid`` for a value that JSON cannot hold.
    """
    try:
        return json.dumps(value, separators=(",", ":"), ensure_ascii=False, allow_nan=False)
    except (TypeError, ValueError) as error:
        raise LaunchwrightError(
            "cache.invalid", f"the cache cannot store this value: {error}"
        ) from error


def decode(text: str | bytes) -> Any:
    """Decode a stored JSON value. Raise ``cache.decode`` for text that is not JSON."""
    try:
        return json.loads(text)
    except ValueError as error:
        raise LaunchwrightError("cache.decode", f"a cached value is not JSON: {error}") from error


def check_ttl(ttl_ms: int | None) -> None:
    """Raise ``cache.invalid`` unless ``ttl_ms`` is None or a positive integer."""
    if ttl_ms is not None and (
        isinstance(ttl_ms, bool) or not isinstance(ttl_ms, int) or ttl_ms <= 0
    ):
        raise LaunchwrightError(
            "cache.invalid", f"ttl_ms must be a positive integer, not {ttl_ms!r}"
        )


def check_by(by: int) -> None:
    """Raise ``cache.invalid`` unless ``by`` is an integer."""
    if isinstance(by, bool) or not isinstance(by, int):
        raise LaunchwrightError("cache.invalid", f"incr needs an integer step, not {by!r}")


def integer_of(text: str) -> int:
    """Return the integer in a stored value. Raise ``cache.command`` for any other value."""
    value = decode(text)
    if isinstance(value, bool) or not isinstance(value, int):
        raise LaunchwrightError("cache.command", "incr found a value that is not an integer")
    return value
