"""Field encryption: AES-256-GCM with a bound AAD, and a blind index for lookups.

The format is the one of the TS ``SealedBox``: ``v1.`` + base64url(nonce | ciphertext | tag),
with a random 12-byte nonce and a 16-byte tag, no padding. A key id other than ``default`` writes
``v2.<kid>.`` + the same body (``sealed_keys.py``).
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import os
import re
from collections.abc import Iterator, Mapping
from itertools import islice

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from launchwright.kernel import LaunchwrightError

from .sealed_keys import (
    KEY_BYTES,
    KeyInput,
    decode_base64,
    key_bytes,
    key_id_of,
    key_ring,
    sealed_text,
    split_sealed,
)

SEALED_PREFIX = "v1."
NONCE_BYTES = 12
TAG_BYTES = 16
DERIVE_BYTES_LABEL = b"launchwright.derive_bytes\x00"
"""The label in front of each block of ``derive_bytes``. It keeps them apart from ``derive``."""
BLOCK_BYTES = 32
MAX_DERIVED_BYTES = 255 * BLOCK_BYTES
_BASE64URL = re.compile(r"^[A-Za-z0-9_-]*$")


def is_foreign_sealed(value: str) -> bool:
    """True for a ``v1.`` value with four dot parts: a foreign layout, never the SealedBox
    format. TS twin: ``isForeignSealed``."""
    parts = value.split(".")
    return len(parts) == 4 and parts[0] == "v1" and all(_BASE64URL.match(p) for p in parts[1:])


def _open_error(reason: str) -> LaunchwrightError:
    return LaunchwrightError("secrets.sealed.open", f"cannot open the sealed value: {reason}")


def _unknown_key(kid: str) -> LaunchwrightError:
    return LaunchwrightError(
        "secrets.sealed.unknown_key",
        f"cannot open the sealed value: no key with the id {kid} in secrets.sealed.keys",
        context={"keyId": kid},
    )


class SealedBox:
    """Seals values with AES-256-GCM and gives a blind index with a separate HMAC key.

    The AAD binds a value to its context (for example ``users.email:<id>``), so a value copied
    to another row does not open. ``key`` has the key id ``default``. ``keys`` adds keys by key
    id, ``current`` names the key id that seals, and ``derive_key`` the one that ``derive`` uses.
    Without ``index_key``, ``blind_index`` raises ``secrets.sealed.no_index``.
    """

    def __init__(
        self,
        key: KeyInput | None,
        index_key: KeyInput | None = None,
        *,
        keys: Mapping[str, KeyInput] | None = None,
        current: str | None = None,
        derive_key: str | None = None,
    ) -> None:
        self._index_key = None if index_key is None else key_bytes(index_key, "indexKey")
        ring = key_ring(key, keys, current, derive_key, self._index_key)
        self._aeads = {kid: AESGCM(raw) for kid, raw in ring.keys.items()}
        self._current = ring.current
        self._derive_key = ring.keys[ring.derive]

    @staticmethod
    def generate_key() -> str:
        """A new random 32-byte key as base64, for a config value."""
        return base64.b64encode(os.urandom(KEY_BYTES)).decode("ascii")

    @property
    def current_key_id(self) -> str:
        """The key id that ``seal`` writes."""
        return self._current

    @property
    def key_ids(self) -> frozenset[str]:
        """Every key id that ``open`` reads."""
        return frozenset(self._aeads)

    def is_current(self, sealed: str) -> bool:
        """True for a framework value with the current key id. It does not open the value."""
        return key_id_of(sealed) == self._current

    def seal(self, plain: str, aad: str) -> str:
        nonce = os.urandom(NONCE_BYTES)
        body = self._aeads[self._current].encrypt(nonce, plain.encode("utf-8"), aad.encode("utf-8"))
        encoded = base64.urlsafe_b64encode(nonce + body).decode("ascii").rstrip("=")
        return sealed_text(self._current, encoded)

    def open(self, sealed: str, aad: str) -> str:
        """Open a sealed value with the key of its key id. A wrong AAD, key or changed byte
        raises ``secrets.sealed.open``, and a key id with no key ``secrets.sealed.unknown_key``.

        A foreign ``v1.`` value with four dot parts raises ``secrets.sealed.foreign``, so it never
        reads as a wrong secret: seal it again with ``lw secrets reseal``.
        """
        if is_foreign_sealed(sealed):
            raise LaunchwrightError(
                "secrets.sealed.foreign",
                "the value has a foreign v1. layout with four dot parts, not the SealedBox"
                " format; seal it again with lw secrets reseal",
            )
        parts = split_sealed(sealed)
        if parts is None:
            raise _open_error("unknown format")
        kid, encoded = parts
        if not _BASE64URL.match(encoded):
            raise _open_error("the body is not base64url")
        try:
            raw = decode_base64(encoded)
        except (binascii.Error, ValueError) as error:
            raise _open_error("the body is not base64url") from error
        if len(raw) < NONCE_BYTES + TAG_BYTES:
            raise _open_error("the value is too short")
        aead = self._aeads.get(kid)
        if aead is None:
            raise _unknown_key(kid)
        try:
            plain = aead.decrypt(raw[:NONCE_BYTES], raw[NONCE_BYTES:], aad.encode("utf-8"))
        except InvalidTag as error:
            raise _open_error(
                "the authentication failed (wrong key, wrong AAD or a changed value)"
            ) from error
        return plain.decode("utf-8")

    def blind_index(self, value: str) -> str:
        """HMAC-SHA256 of the value with the index key, as lower-case hex."""
        if self._index_key is None:
            raise LaunchwrightError(
                "secrets.sealed.no_index",
                "the sealed box has no blind index key; set secrets.sealed.indexKey",
            )
        return hmac.new(self._index_key, value.encode("utf-8"), hashlib.sha256).hexdigest()

    def derive(
        self, subject: str, alphabet: str, length: int, *, classes: tuple[str, ...] = ()
    ) -> str:
        """A deterministic secret of ``length`` characters for ``subject``, from the derive key.

        Block i of the stream is HMAC-SHA256(key, UTF-8(subject) + uint32_be(i)). A byte below the
        largest multiple of ``len(alphabet)`` that fits in 256 selects
        ``alphabet[byte % len(alphabet)]``. A larger byte is rejected, so each character is equally
        likely. The stream is cut into candidates of ``length`` characters. The first candidate
        that holds one character of each group in ``classes`` is the secret.

        Start ``subject`` with a domain label (``smtp:<host>``), so two uses of the key never give
        the same secret. The same key and subject always give the same secret. Never log it.
        """
        if not subject:
            raise _derive_error("the subject is empty")
        if len(set(alphabet)) != len(alphabet) or not 2 <= len(alphabet) <= 256:
            raise _derive_error("the alphabet must hold 2 to 256 different characters")
        if length < 1:
            raise _derive_error("the length must be 1 or more")
        if any(not group or not set(group) <= set(alphabet) for group in classes):
            raise _derive_error("each class must be a non-empty part of the alphabet")
        if len(classes) > length:
            raise _derive_error("the length is too short to hold each class")
        stream = _derived_characters(self._derive_key, subject.encode("utf-8"), alphabet)
        while True:
            candidate = "".join(islice(stream, length))
            if all(any(c in group for c in candidate) for group in classes):
                return candidate

    def derive_bytes(self, subject: str, length: int) -> bytes:
        """``length`` deterministic bytes for ``subject``, from the derive key. TS: ``deriveBytes``.

        Block i is HMAC-SHA256(key, ``DERIVE_BYTES_LABEL`` + UTF-8(subject) + uint32_be(i)). The
        blocks are joined and cut to ``length``, 1 to 8160 bytes. Start ``subject`` with a domain
        label (``hmac:<purpose>``), as for ``derive``. Never log the result.
        """
        if not subject:
            raise _derive_error("the subject is empty")
        if isinstance(length, bool) or not isinstance(length, int):
            raise _derive_error("the length must be a whole number")
        if not 1 <= length <= MAX_DERIVED_BYTES:
            raise _derive_error(f"the length must be 1 to {MAX_DERIVED_BYTES} bytes")
        message = DERIVE_BYTES_LABEL + subject.encode("utf-8")
        count = (length + BLOCK_BYTES - 1) // BLOCK_BYTES
        blocks = (
            hmac.new(self._derive_key, message + i.to_bytes(4, "big"), hashlib.sha256).digest()
            for i in range(count)
        )
        return b"".join(blocks)[:length]


def _derive_error(reason: str) -> LaunchwrightError:
    return LaunchwrightError("secrets.sealed.derive", f"cannot derive a secret: {reason}")


def _derived_characters(key: bytes, message: bytes, alphabet: str) -> Iterator[str]:
    limit = len(alphabet) * (256 // len(alphabet))
    counter = 0
    while True:
        block = hmac.new(key, message + counter.to_bytes(4, "big"), hashlib.sha256).digest()
        yield from (alphabet[byte % len(alphabet)] for byte in block if byte < limit)
        counter += 1
