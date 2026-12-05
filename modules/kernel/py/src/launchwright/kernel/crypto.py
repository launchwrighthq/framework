"""Constant-time compares and HMAC-SHA256 for signatures and tokens."""

import base64
import hashlib
import hmac
from collections.abc import Sequence

type Part = str | bytes
"""One part of a signed message. Text is UTF-8."""


def safe_equal(a: str | bytes, b: str | bytes) -> bool:
    """Compare two values in constant time. A length mismatch returns False."""
    left = a.encode() if isinstance(a, str) else a
    right = b.encode() if isinstance(b, str) else b
    return hmac.compare_digest(left, right)


def _bytes(value: Part) -> bytes:
    return value.encode("utf-8") if isinstance(value, str) else value


def _hmac(key: Part, data: Part | Sequence[Part]) -> bytes:
    mac = hmac.new(_bytes(key), digestmod=hashlib.sha256)
    for part in [data] if isinstance(data, str | bytes) else data:
        mac.update(_bytes(part))
    return mac.digest()


def hmac_hex(key: Part, data: Part | Sequence[Part]) -> str:
    """HMAC-SHA256 of ``data`` (the parts in order), as lower-case hex."""
    return _hmac(key, data).hex()


def hmac_base64(key: Part, data: Part | Sequence[Part]) -> str:
    """HMAC-SHA256 of ``data``, as base64: the Standard Webhooks (Svix) form."""
    return base64.b64encode(_hmac(key, data)).decode("ascii")
