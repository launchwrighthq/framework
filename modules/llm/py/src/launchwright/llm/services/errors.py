"""LLM call errors: one kind per failure, and the retry and failover rules of the kinds.

The same kinds, codes and 400 markers as the TS side (``ts/src/services/errors.mts``).
"""

from __future__ import annotations

import asyncio
import email.utils
import re
from collections.abc import Mapping
from typing import Any, Literal

from launchwright.kernel import LaunchwrightError, SystemClock

type LlmErrorKind = Literal[
    "rate_limit",
    "server",
    "network",
    "timeout",
    "invalid_request",
    "auth",
    "billing",
    "not_found",
    "refusal",
    "blank",
    "malformed",
    "rejected",
    "truncated",
    "capacity",
    "config",
    "unsupported",
    "aborted",
    "other",
]

PROVIDER_400_MARKERS = (
    "credit balance",
    "billing",
    "quota",
    "insufficient_quota",
    "payment required",
)
"""Words in a 400 body that mark a provider-side refusal (no credit, a quota): it fails over."""
AUTH_400_MARKERS = ("api_key_invalid", "api key not valid", "invalid api key", "invalid x-api-key")
"""Words in a 400 body that mark a refused key (Gemini answers 400 to a bad key)."""


def code_of(kind: LlmErrorKind) -> str:
    """``llm.<kind>``, and ``llm.request.invalid`` for a caller error."""
    return "llm.request.invalid" if kind == "invalid_request" else f"llm.{kind}"


class LlmError(LaunchwrightError):
    """A failed LLM call. ``context`` holds the facts: kind, status, retry_after_ms, driver,
    profile, model. Never a key."""

    def __init__(
        self,
        kind: LlmErrorKind,
        message: str,
        *,
        status: int | None = None,
        retry_after_ms: int | None = None,
        driver: str | None = None,
        profile: str | None = None,
        model: str | None = None,
        key: str | None = None,
        code: str | None = None,
    ) -> None:
        facts: dict[str, Any] = {"kind": kind}
        for name, value in (
            ("status", status),
            ("retry_after_ms", retry_after_ms),
            ("driver", driver),
            ("profile", profile),
            ("model", model),
            ("key", key),
        ):
            if value is not None:
                facts[name] = value
        super().__init__(code or code_of(kind), message, context=facts)
        self.kind: LlmErrorKind = kind
        self.status = status
        self.retry_after_ms = retry_after_ms


def retries_same(kind: LlmErrorKind) -> bool:
    """True for a kind that the service retries on the same link."""
    return kind in ("rate_limit", "server", "network", "timeout")


def fails_over(kind: LlmErrorKind) -> bool:
    """True for a kind that the service tries on the next link. ``invalid_request`` also goes to
    the next link when ``on_invalid`` of the limits is ``next``."""
    return kind not in ("invalid_request", "aborted")


def kind_of_status(status: int, body: str = "") -> LlmErrorKind:
    """The kind of an HTTP status. ``body`` is read only for the 400 markers."""
    if status == 429:
        return "rate_limit"
    if status == 408:
        return "timeout"
    if status >= 500:
        return "server"
    if status in (401, 403):
        return "auth"
    if status == 404:
        return "not_found"
    if status == 402:
        return "billing"
    if status in (400, 422):
        lower = body.lower()
        if any(m in lower for m in AUTH_400_MARKERS):
            return "auth"
        return "billing" if any(m in lower for m in PROVIDER_400_MARKERS) else "invalid_request"
    return "other"


def retry_after_ms_of(headers: Mapping[str, str] | None, now: float | None = None) -> int | None:
    """``retry-after-ms``, then ``retry-after`` in seconds or as an HTTP date, in milliseconds.

    ``now`` is a clock timestamp in seconds; without it, the time of the system clock."""
    if headers is None:
        return None
    lower = {k.lower(): v for k, v in headers.items()}
    ms = lower.get("retry-after-ms", "").strip()
    if re.fullmatch(r"\d+(\.\d+)?", ms):
        return round(float(ms))
    value = lower.get("retry-after", "").strip()
    if not value:
        return None
    if re.fullmatch(r"\d+(\.\d+)?", value):
        return round(float(value) * 1000)
    try:
        at = email.utils.parsedate_to_datetime(value).timestamp()
    except (TypeError, ValueError):
        return None
    return max(0, round((at - (now if now is not None else SystemClock().timestamp())) * 1000))


def retry_delay_of(body: str) -> int | None:
    """The ``retryDelay`` of a Google ``RetryInfo`` error detail (``"2s"``), in milliseconds."""
    m = re.search(r'"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"', body)
    return round(float(m[1]) * 1000) if m else None


def error_summary(err: BaseException) -> str:
    """The code and the message of an error, cut to 500 characters, for the ledger."""
    text = (
        f"{err.code}: {err.message}"
        if isinstance(err, LaunchwrightError)
        else f"{type(err).__name__}: {err}"
    )
    return text if len(text) <= 500 else text[:497] + "..."


def as_llm_error(
    err: BaseException,
    *,
    driver: str | None = None,
    profile: str | None = None,
    model: str | None = None,
) -> LlmError:
    """Wraps any error that is not an LlmError: a cancel is ``aborted``, a timeout ``timeout``,
    anything else ``network``."""
    if isinstance(err, LlmError):
        return err
    facts: dict[str, Any] = {"driver": driver, "profile": profile, "model": model}
    if isinstance(err, asyncio.CancelledError):
        return LlmError("aborted", f"The call was cancelled: {err}", **facts)
    if isinstance(err, TimeoutError) or "timeout" in type(err).__name__.lower():
        return LlmError(
            "timeout", f"{driver or 'the provider'} did not answer in time: {err}", **facts
        )
    return LlmError("network", f"The call to {driver or 'the provider'} failed: {err}", **facts)
