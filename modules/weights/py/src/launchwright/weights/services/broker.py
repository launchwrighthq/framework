"""Broker-signed weight URLs: ask the gpu broker for a presigned URL and check its signature.

An untrusted GPU host holds no storage key. It asks the broker (``POST /v1/weights/url`` with
its bearer token) for a presigned GET of one blob. The broker signs each reply with its Ed25519
key. The host trusts a URL only when the signature checks against a broker public key of its
config, the signed sha256 is the one it asked for, and the reply has not expired.

The signed message is UTF-8 text with three newlines (``WEIGHT_URL_CONTEXT`` first)::

    lw-weights-url-v1\\n<sha256>\\n<expires_at>\\n<url>

``expires_at`` is Unix seconds. The signature and each public key are standard base64 of the raw
Ed25519 bytes (64 and 32). ``launchwright.gpu.broker`` signs the same message.
"""

from __future__ import annotations

import base64
import binascii
import logging
import time
from collections.abc import Callable, Sequence
from dataclasses import dataclass

import httpx
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
from launchwright.kernel import LaunchwrightError

from .lock import LockedFile, WeightSet

log = logging.getLogger("launchwright.weights")

#: The first line of the signed message. It keeps a weight signature from passing as another one.
WEIGHT_URL_CONTEXT = "lw-weights-url-v1"


def weight_url_message(sha256: str, expires_at: int, url: str) -> bytes:
    """The bytes that the broker signs for one weight URL."""
    return f"{WEIGHT_URL_CONTEXT}\n{sha256}\n{expires_at}\n{url}".encode()


def _b64(value: str, what: str, size: int, code: str = "weights.broker.key") -> bytes:
    try:
        raw = base64.b64decode(value, validate=True)
    except (binascii.Error, ValueError) as error:
        raise LaunchwrightError(
            code, f"the {what} is not base64", context={"what": what}
        ) from error
    if len(raw) != size:
        raise LaunchwrightError(
            code,
            f"the {what} has {len(raw)} bytes, not {size}",
            context={"what": what},
        )
    return raw


def public_keys(encoded: Sequence[str]) -> list[Ed25519PublicKey]:
    """The broker public keys from base64. Raise ``weights.broker.key`` for a bad one."""
    if not encoded:
        raise LaunchwrightError(
            "weights.broker.key", "a broker fetch needs at least one broker public key"
        )
    return [Ed25519PublicKey.from_public_bytes(_b64(k, "broker public key", 32)) for k in encoded]


@dataclass(frozen=True)
class SignedUrl:
    """One broker reply that passed every check."""

    sha256: str
    url: str
    expires_at: int


def verify_weight_url(
    keys: Sequence[Ed25519PublicKey],
    sha256: str,
    reply: object,
    *,
    now: float,
) -> SignedUrl:
    """Check a broker reply for ``sha256``. Raise ``weights.broker.signature`` when the reply has
    no signature or no key verifies it, and ``weights.broker.expired`` when it has expired."""
    if not isinstance(reply, dict):
        raise LaunchwrightError("weights.broker.reply", "the broker reply is not a JSON object")
    url, expires_at, signature = reply.get("url"), reply.get("expires_at"), reply.get("signature")
    if not isinstance(url, str) or not isinstance(expires_at, int):
        raise LaunchwrightError(
            "weights.broker.reply",
            "the broker reply has no url or no expires_at",
            context={"sha256": sha256},
        )
    if not isinstance(signature, str):
        raise LaunchwrightError(
            "weights.broker.signature",
            "the broker reply is not signed; set gpu.broker.weights.signingKey on the broker",
            context={"sha256": sha256},
        )
    raw = _b64(signature, "broker signature", 64, "weights.broker.signature")
    message = weight_url_message(sha256, expires_at, url)
    for key in keys:
        try:
            key.verify(raw, message)
        except InvalidSignature:
            continue
        if expires_at <= now:
            raise LaunchwrightError(
                "weights.broker.expired",
                "the broker URL has expired; check the clock of this host",
                context={"sha256": sha256, "expires_at": expires_at},
            )
        return SignedUrl(sha256, url, expires_at)
    raise LaunchwrightError(
        "weights.broker.signature",
        "no broker public key verifies the signature of the weight URL",
        context={"sha256": sha256},
    )


class BrokerSigner:
    """A ``UrlSigner`` that asks the gpu broker for each URL and checks its signature.

    A 404 (the broker does not hold the blob) and a broker that cannot be reached give None, so
    the fetch goes on to the mirror. A refused token, a bad reply, a bad signature and an expired
    reply raise: a host never downloads from a URL that the broker did not sign. No URL and no
    token goes to a log line or an error.
    """

    def __init__(
        self,
        broker_url: str,
        token: str,
        keys: Sequence[str],
        *,
        http: httpx.Client | None = None,
        timeout: float = 30.0,
        clock: Callable[[], float] = time.time,
    ) -> None:
        self.endpoint = f"{broker_url.rstrip('/')}/v1/weights/url"
        self.token = token
        self._keys = public_keys(keys)
        self._http = http or httpx.Client(timeout=timeout)
        self._clock = clock

    def __call__(self, weight_set: WeightSet, file: LockedFile) -> str | None:
        try:
            reply = self._http.post(
                self.endpoint,
                json={"sha256": file.sha256},
                headers={"authorization": f"Bearer {self.token}"},
            )
        except httpx.HTTPError as error:
            log.warning(
                "weights: broker unreachable for %s of %s (%s); trying the mirror",
                file.path,
                weight_set.name,
                type(error).__name__,
            )
            return None
        if reply.status_code == 404:
            return None
        if reply.status_code in (401, 403):
            raise LaunchwrightError(
                "weights.broker.denied",
                f"the broker refused the token of this host ({reply.status_code})",
                context={"status": reply.status_code},
            )
        if reply.status_code >= 500:
            log.warning(
                "weights: broker answered %s for %s of %s; trying the mirror",
                reply.status_code,
                file.path,
                weight_set.name,
            )
            return None
        if reply.status_code != 200:
            raise LaunchwrightError(
                "weights.broker.reply",
                f"the broker answered {reply.status_code}",
                context={"status": reply.status_code, "sha256": file.sha256},
            )
        try:
            body = reply.json()
        except ValueError as error:
            raise LaunchwrightError(
                "weights.broker.reply",
                "the broker reply is not JSON",
                context={"sha256": file.sha256},
            ) from error
        return verify_weight_url(self._keys, file.sha256, body, now=self._clock()).url

    def close(self) -> None:
        self._http.close()
