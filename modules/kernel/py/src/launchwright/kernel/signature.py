"""Signature headers and signed timestamps, as ``signature.mts`` of the TS kernel."""

from __future__ import annotations

import math
import re

from .errors import LaunchwrightError

_DIGITS = re.compile(r"[0-9]{1,16}")
_MAX_SAFE_INTEGER = 2**53 - 1
_MS_FROM = 10**12
"""A timestamp of this value or more is in milliseconds."""


def parse_signature_header(header: str) -> dict[str, list[str]]:
    """The entries of a signature header, by key. Two forms are read:

    - ``t=1700000000,v1=abc,v1=def`` (Stripe, ``Lw-Signature``): ``key=value`` parts split by
      commas;
    - ``v1,c2ln v1,b3Ro`` (Standard Webhooks): ``version,value`` entries split by spaces.

    An entry whose text before the first comma holds no ``=`` is the second form. Values keep
    their case.
    """
    out: dict[str, list[str]] = {}

    def add(key: str, value: str) -> None:
        if key and value:
            out.setdefault(key, []).append(value)

    for entry in header.split():
        comma = entry.find(",")
        if comma > 0 and "=" not in entry[:comma]:
            add(entry[:comma], entry[comma + 1 :])
            continue
        for part in entry.split(","):
            eq = part.find("=")
            if eq > 0:
                add(part[:eq].strip(), part[eq + 1 :].strip())
    return out


def _whole(ts: str | int | float) -> int | None:
    if isinstance(ts, str):
        return int(ts) if _DIGITS.fullmatch(ts) else None
    if isinstance(ts, bool):
        return None
    if isinstance(ts, float) and not ts.is_integer():
        return None
    n = int(ts)
    return n if 0 <= n <= _MAX_SAFE_INTEGER else None


def check_timestamp(ts: str | int | float, now_ms: float, tolerance_sec: float) -> int | float:
    """Check a signed timestamp and return it in seconds.

    ``ts`` is Unix seconds, or milliseconds when it is 1e12 or more. Raises
    ``kernel.timestamp.invalid`` for a value that is not a whole number, and
    ``kernel.timestamp.skew`` when it is more than ``tolerance_sec`` from ``now_ms``.
    """
    n = _whole(ts)
    if n is None:
        raise LaunchwrightError(
            "kernel.timestamp.invalid",
            "The timestamp is not a whole number of seconds or milliseconds",
        )
    seconds: int | float = n if n < _MS_FROM else (n // 1000 if n % 1000 == 0 else n / 1000)
    skew_ms = abs(now_ms - seconds * 1000)
    if skew_ms > tolerance_sec * 1000:
        skew_sec = math.floor(skew_ms / 1000 + 0.5)
        raise LaunchwrightError(
            "kernel.timestamp.skew",
            f"The timestamp is {skew_sec} s from the current time (at most {tolerance_sec} s)",
            context={"skew_sec": skew_sec, "tolerance_sec": tolerance_sec},
        )
    return seconds
