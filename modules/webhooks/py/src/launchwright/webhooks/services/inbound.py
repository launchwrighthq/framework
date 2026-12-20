"""Inbound webhook checks, the same schemes as ``inbound.mts`` of the TS package.

Every check uses the raw body bytes and ``safe_equal``. An error never holds a secret or a
signature value.
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import json
import re
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Literal, Protocol

from launchwright.kernel import (
    Clock,
    LaunchwrightError,
    SystemClock,
    check_timestamp,
    message_of,
    safe_equal,
)

SIGNATURE_HEADER = "Lw-Signature"
DELIVERY_HEADER = "Lw-Delivery"
SIGNATURE_VERSION = "v2"
"""The entry name of the current scheme in ``Lw-Signature``. ``v1`` signed no id and is refused."""
DELIVERY_ID = re.compile(r"[A-Za-z0-9_-]{1,128}")
"""A delivery id: 1 to 128 letters, digits, ``_`` or ``-``. Use ``fullmatch``."""
STRICT_BASE64 = re.compile(r"(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?")
"""Base64 with the exact padding. ``b64decode(validate=True)`` of Python 3.12.3 accepts more."""

DEFAULT_TOLERANCE_SEC = 300
"""The default timestamp tolerance: 5 minutes before or after the current time."""

type VerifyFailure = Literal["header", "timestamp", "signature"]
"""Why a check failed. Each reason is one error code ``webhooks.inbound.<reason>``."""

type HmacEncoding = Literal["hex", "base64"]
"""The encoding of an ``hmac_sha256`` signature: hex in any case, or standard base64."""

_SHA256_PREFIX = re.compile(r"^sha256=", re.IGNORECASE)


@dataclass(frozen=True)
class Verified:
    """A check that passed. ``id`` and ``timestamp`` are None when the scheme has none.

    ``id`` is the message id of the headers, a label. ``dedupe_key`` is a value that the signature
    covers, so a replay with another id header cannot change it. Dedupe on ``dedupe_key``, never
    on ``id``.
    """

    id: str | None = None
    timestamp: int | float | None = None
    dedupe_key: str | None = None


@dataclass(frozen=True)
class Refused:
    """A check that failed."""

    reason: VerifyFailure
    message: str


type VerifyOutcome = Verified | Refused


class InboundVerifier(Protocol):
    """A signature scheme. ``headers`` has lower-case names. ``now_sec`` is in Unix seconds."""

    @property
    def name(self) -> str: ...

    def verify(self, body: bytes, headers: Mapping[str, str], now_sec: int) -> VerifyOutcome: ...


@dataclass(frozen=True)
class FunctionVerifier:
    """An ``InboundVerifier`` from a name and a function."""

    name: str
    check: Callable[[bytes, Mapping[str, str], int], VerifyOutcome]

    def verify(self, body: bytes, headers: Mapping[str, str], now_sec: int) -> VerifyOutcome:
        return self.check(body, headers, now_sec)


@dataclass(frozen=True)
class VerifiedInbound:
    """A body that passed its check."""

    id: str | None
    """The message id from the headers, when the scheme has one. Only a label."""
    timestamp: int | float | None
    """The signed timestamp in Unix seconds, when the scheme has one."""
    body: bytes
    """The raw bytes that the check used."""
    dedupe_key: str | None = None
    """A key that the signature covers, for a receipt dedupe. None when the scheme gives none."""

    def text(self) -> str:
        """The body as UTF-8 text."""
        return self.body.decode("utf-8")

    def json(self) -> Any:
        """The body parsed as JSON. Parse it only after the check, never before."""
        return json.loads(self.body)


def _lower(headers: Mapping[str, str]) -> dict[str, str]:
    return {str(name).lower(): value for name, value in headers.items()}


def _timestamp_outcome(raw: str, now_sec: int, tolerance_sec: int) -> int | float | Refused:
    """A signed timestamp within ``tolerance_sec`` of ``now_sec``, in Unix seconds, or a failure."""
    try:
        seconds = check_timestamp(raw, now_sec * 1000, tolerance_sec)
    except LaunchwrightError as error:
        return Refused("timestamp", message_of(error))
    return seconds


def _now_sec(now: datetime | float | None, clock: Clock | None) -> int:
    if now is None:
        return int((clock or SystemClock()).timestamp())
    if isinstance(now, datetime):
        return int(now.timestamp())
    return int(now)


def verify_inbound(
    raw_body: bytes,
    headers: Mapping[str, str],
    verifier: InboundVerifier,
    *,
    now: datetime | float | None = None,
    clock: Clock | None = None,
) -> VerifiedInbound:
    """Check a webhook body against its signature headers and return the verified body.

    ``raw_body`` must be the raw request bytes (``await request.body()`` in Starlette). A body
    that was parsed and serialised again has other bytes and fails. ``now`` is a ``datetime`` or
    Unix seconds; when it is None, the time of ``clock`` (default ``SystemClock``). Raises
    ``LaunchwrightError`` with code ``webhooks.inbound.body``, ``.header``, ``.timestamp`` or
    ``.signature``.
    """
    if not isinstance(raw_body, bytes | bytearray | memoryview):
        raise LaunchwrightError(
            "webhooks.inbound.body",
            "verify_inbound needs the raw body bytes, not a string or a parsed object.",
            context={"verifier": verifier.name, "type": type(raw_body).__name__},
        )
    body = bytes(raw_body)
    outcome = verifier.verify(body, _lower(headers), _now_sec(now, clock))
    if isinstance(outcome, Refused):
        raise LaunchwrightError(
            f"webhooks.inbound.{outcome.reason}",
            f'The webhook check "{verifier.name}" failed: {outcome.message}.',
            context={"verifier": verifier.name, "reason": outcome.reason},
        )
    return VerifiedInbound(
        id=outcome.id, timestamp=outcome.timestamp, body=body, dedupe_key=outcome.dedupe_key
    )


def _sign_lw(secret: str, timestamp_sec: float, delivery_id: str, body: bytes) -> str:
    """The hex HMAC-SHA256 of ``<timestamp_sec>.<delivery_id>.`` and the body, keyed with the
    whole secret as UTF-8. The same as ``signLw`` of the TS package."""
    mac = hmac.new(
        secret.encode("utf-8"), f"{timestamp_sec}.{delivery_id}.".encode(), hashlib.sha256
    )
    mac.update(body)
    return mac.hexdigest()


def lw_signature(secret: str, tolerance_sec: int = DEFAULT_TOLERANCE_SEC) -> InboundVerifier:
    """The receiver side of ``Lw-Signature: t=<unix>,v2=<hex>``.

    The signed string is ``<t>.<Lw-Delivery>.<body>``, so the id and the dedupe key are the
    signed ``Lw-Delivery``. More than one ``v2`` entry is allowed; one match is enough. A header
    with only ``v1`` entries (the old scheme, which signed no id) fails as ``header``.
    """
    sig_name = SIGNATURE_HEADER.lower()
    id_name = DELIVERY_HEADER.lower()

    def check(body: bytes, headers: Mapping[str, str], now_sec: int) -> VerifyOutcome:
        header = headers.get(sig_name)
        if header is None:
            return Refused("header", f"the {SIGNATURE_HEADER} header is missing")
        t: str | None = None
        old = False
        sigs: list[str] = []
        for part in header.split(","):
            key, eq, value = part.partition("=")
            if not eq:
                continue
            key, value = key.strip(), value.strip()
            if key == "t":
                t = value
            elif key == SIGNATURE_VERSION:
                sigs.append(value.lower())
            elif key == "v1":
                old = True
        if not sigs and old:
            return Refused(
                "header",
                f"the {SIGNATURE_HEADER} header has only v1 entries, which sign no delivery id; "
                f"the sender must sign {SIGNATURE_VERSION}",
            )
        if t is None or not sigs:
            return Refused(
                "header", f"the {SIGNATURE_HEADER} header has no t= or no {SIGNATURE_VERSION}= part"
            )
        delivery_id = headers.get(id_name)
        if delivery_id is None or DELIVERY_ID.fullmatch(delivery_id) is None:
            return Refused(
                "header",
                f"the {DELIVERY_HEADER} header is missing or is not 1 to 128 letters, "
                'digits, "_" or "-"',
            )
        timestamp = _timestamp_outcome(t, now_sec, tolerance_sec)
        if isinstance(timestamp, Refused):
            return timestamp
        expected = _sign_lw(secret, timestamp, delivery_id, body)
        if not any(safe_equal(s, expected) for s in sigs):
            return Refused(
                "signature",
                f"no {SIGNATURE_VERSION} signature matches the delivery id and the body",
            )
        return Verified(id=delivery_id, timestamp=timestamp, dedupe_key=delivery_id)

    return FunctionVerifier("lw-signature", check)


def _signature_key(signature: str) -> str:
    """The dedupe key of a scheme that signs no id: ``sha256:`` and the SHA-256 of the signature."""
    return "sha256:" + hashlib.sha256(signature.encode("utf-8")).hexdigest()


def hmac_sha256_hex(header: str, secret: str, *, id_header: str | None = None) -> InboundVerifier:
    """A hex HMAC-SHA256 of the raw body in one header, as ``X-Hub-Signature-256: sha256=<hex>``.

    A ``sha256=`` prefix is optional. The scheme signs no timestamp and no id, so it has no
    tolerance check. The dedupe key is the SHA-256 of the verified signature, which the body
    fixes. The ``id_header`` value is only the label ``id``: the signature does not cover it.
    """
    return _body_hmac(header, secret, "hex", id_header)


def hmac_sha256(
    header: str,
    secret: str,
    *,
    encoding: HmacEncoding = "hex",
    id_header: str | None = None,
) -> InboundVerifier:
    """An HMAC-SHA256 of the raw body in one header, in hex or in standard base64.

    It is ``hmac_sha256_hex`` with a choice of encoding, and it refuses an empty secret, with
    which anyone can sign: it raises ``webhooks.inbound.secret``. The verifier name is
    ``hmac-sha256-<encoding>``. The same as ``hmacSha256`` of the TS package.
    """
    if secret == "":
        raise LaunchwrightError(
            "webhooks.inbound.secret",
            f"The HMAC secret of the {header} check is empty. Set the shared secret of the sender.",
            context={"header": header},
        )
    return _body_hmac(header, secret, encoding, id_header)


def _body_hmac(
    header: str, secret: str, encoding: HmacEncoding, id_header: str | None
) -> InboundVerifier:
    name = header.lower()

    def check(body: bytes, headers: Mapping[str, str], now_sec: int) -> VerifyOutcome:
        value = headers.get(name)
        if value is None:
            return Refused("header", f"the {header} header is missing")
        signature = _SHA256_PREFIX.sub("", value.strip())
        digest = hmac.new(secret.encode("utf-8"), body, hashlib.sha256)
        if encoding == "hex":
            given, expected = signature.lower(), digest.hexdigest()
        else:
            given, expected = signature, base64.b64encode(digest.digest()).decode("ascii")
        if not safe_equal(given, expected):
            return Refused("signature", f"the {header} signature does not match the body")
        return Verified(
            id=headers.get(id_header.lower()) if id_header else None,
            dedupe_key=_signature_key(expected),
        )

    return FunctionVerifier(f"hmac-sha256-{encoding}", check)


def standard_webhooks(secret: str, tolerance_sec: int = DEFAULT_TOLERANCE_SEC) -> InboundVerifier:
    """The Standard Webhooks scheme (Svix).

    Headers ``webhook-id``, ``webhook-timestamp`` and ``webhook-signature`` (or ``svix-*``). The
    signature is base64 HMAC-SHA256 of ``<id>.<timestamp>.<body>``, keyed with the base64 part of
    the ``whsec_`` secret. The signature header holds ``v1,<base64>`` entries split by spaces.
    """
    encoded = secret.removeprefix("whsec_")
    try:
        if STRICT_BASE64.fullmatch(encoded) is None:
            raise ValueError("not strict base64")
        key = base64.b64decode(encoded, validate=True)
    except (binascii.Error, ValueError) as error:
        raise LaunchwrightError(
            "webhooks.inbound.secret",
            "The Standard Webhooks secret is not base64. "
            "Use the whsec_<base64> value of the sender.",
        ) from error
    if not key:
        raise LaunchwrightError(
            "webhooks.inbound.secret",
            "The Standard Webhooks secret is empty. Use the whsec_<base64> value of the sender.",
        )

    def check(body: bytes, headers: Mapping[str, str], now_sec: int) -> VerifyOutcome:
        def get(name: str) -> str | None:
            value = headers.get(f"webhook-{name}")
            return value if value is not None else headers.get(f"svix-{name}")

        msg_id, ts, sig = get("id"), get("timestamp"), get("signature")
        if msg_id is None or ts is None or sig is None:
            return Refused(
                "header",
                "a webhook-id, webhook-timestamp or webhook-signature header is missing",
            )
        timestamp = _timestamp_outcome(ts, now_sec, tolerance_sec)
        if isinstance(timestamp, Refused):
            return timestamp
        mac = hmac.new(key, f"{msg_id}.{ts}.".encode(), hashlib.sha256)
        mac.update(body)
        expected = base64.b64encode(mac.digest()).decode("ascii")
        given = [
            parts[1]
            for parts in (entry.split(",") for entry in sig.split(" "))
            if parts[0] == "v1" and len(parts) > 1
        ]
        if not given:
            return Refused("header", "the webhook-signature header has no v1 entry")
        if not any(safe_equal(g, expected) for g in given):
            return Refused("signature", "no v1 signature matches the body")
        return Verified(id=msg_id, timestamp=timestamp, dedupe_key=msg_id)

    return FunctionVerifier("standard-webhooks", check)
