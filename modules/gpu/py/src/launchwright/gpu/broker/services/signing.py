"""The broker signer of weight URLs. ``lw-weights fetch --broker`` checks the signature.

The signed message is UTF-8 text: ``lw-weights-url-v1\\n<sha256>\\n<expires_at>\\n<url>``, with
``expires_at`` in Unix seconds. The signature and the keys are standard base64 of the raw Ed25519
bytes. ``launchwright.weights.services.broker`` holds the verifier of the same message.
"""

from __future__ import annotations

import base64
import binascii

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
from launchwright.kernel import LaunchwrightError

WEIGHT_URL_CONTEXT = "lw-weights-url-v1"


def weight_url_message(sha256: str, expires_at: int, url: str) -> bytes:
    """The bytes that the broker signs for one weight URL."""
    return f"{WEIGHT_URL_CONTEXT}\n{sha256}\n{expires_at}\n{url}".encode()


class WeightUrlSigner:
    """Signs weight URLs with an Ed25519 key from its base64 32-byte seed."""

    def __init__(self, seed: str) -> None:
        try:
            raw = base64.b64decode(seed, validate=True)
        except (binascii.Error, ValueError) as error:
            raise LaunchwrightError(
                "gpu.broker.signing_key", "broker.weights.signingKey is not base64"
            ) from error
        if len(raw) != 32:
            raise LaunchwrightError(
                "gpu.broker.signing_key",
                f"broker.weights.signingKey has {len(raw)} bytes, not 32",
            )
        self._key = Ed25519PrivateKey.from_private_bytes(raw)

    @property
    def public_key(self) -> str:
        """The base64 public key, for config ``weights.broker.publicKeys`` of a host."""
        raw = self._key.public_key().public_bytes(Encoding.Raw, PublicFormat.Raw)
        return base64.b64encode(raw).decode()

    def sign(self, sha256: str, expires_at: int, url: str) -> str:
        """The base64 signature of one weight URL."""
        return base64.b64encode(
            self._key.sign(weight_url_message(sha256, expires_at, url))
        ).decode()
