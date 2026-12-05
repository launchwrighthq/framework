"""The key ring of the sealed box and the sealed layout with a key id.

``v1.<body>`` opens with the key id ``default``. ``v2.<kid>.<body>`` names its key id. The body is
base64url(nonce | ciphertext | tag) in both layouts.
"""

from __future__ import annotations

import base64
import binascii
import re
from collections.abc import Mapping
from dataclasses import dataclass

from launchwright.kernel import LaunchwrightError, safe_equal

DEFAULT_KEY_ID = "default"
KEY_BYTES = 32
KEY_ID = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
ENV_KEY = re.compile(r"^[A-Z_][A-Z0-9_]*$")

type KeyInput = bytes | str


def decode_base64(text: str) -> bytes:
    """Decode base64 or base64url text, with or without padding."""
    body = text.strip().replace("-", "+").replace("_", "/")
    return base64.b64decode(body + "=" * (-len(body) % 4), validate=True)


def key_error(message: str, key: str) -> LaunchwrightError:
    return LaunchwrightError("secrets.sealed.key", message, context={"key": key})


def key_bytes(value: KeyInput, key: str) -> bytes:
    """The 32 bytes of a key. ``key`` names the setting in the error, never the value."""
    try:
        raw = decode_base64(value) if isinstance(value, str) else bytes(value)
    except (binascii.Error, ValueError) as error:
        raise key_error(f"the {key} is not base64", key) from error
    if len(raw) != KEY_BYTES:
        raise key_error(f"the {key} must be {KEY_BYTES} bytes (base64), it is {len(raw)}", key)
    return raw


def key_id_of(sealed: str) -> str | None:
    """The key id of a value in the framework layout, or None for any other value."""
    if sealed.startswith("v1."):
        return DEFAULT_KEY_ID if "." not in sealed[3:] else None
    parts = sealed.split(".")
    if len(parts) == 3 and parts[0] == "v2" and KEY_ID.match(parts[1]):
        return parts[1]
    return None


def split_sealed(sealed: str) -> tuple[str, str] | None:
    """The key id and the body of a framework value, or None for any other value."""
    kid = key_id_of(sealed)
    if kid is None:
        return None
    return kid, sealed.rsplit(".", 1)[1]


def sealed_text(kid: str, body: str) -> str:
    """The stored text: the ``v1.`` layout for ``default``, so old readers still open it."""
    return f"v1.{body}" if kid == DEFAULT_KEY_ID else f"v2.{kid}.{body}"


@dataclass(frozen=True)
class KeyRing:
    """The keys by key id, the key id that seals, and the key id that ``derive`` uses."""

    keys: Mapping[str, bytes]
    current: str
    derive: str


def keys_from_env(names: Mapping[str, str], environ: Mapping[str, str]) -> dict[str, str]:
    """The key values of setting ``secrets.sealed.keys``, which maps each key id to an env key
    name. A missing or empty env key raises ``secrets.sealed.key`` that names the env key only."""
    keys: dict[str, str] = {}
    for kid, name in names.items():
        value = environ.get(name, "")
        if not value:
            raise key_error(f"the env key {name} of key id {kid} is not set", f"keys.{kid}")
        keys[kid] = value
    return keys


def holds_sealing_key(
    key: str | None, names: Mapping[str, str], environ: Mapping[str, str]
) -> bool:
    """True when the process holds a sealing key: ``key`` is set, or ``environ`` sets an env key
    that ``names`` holds. TS twin: ``holdsSealingKey``."""
    return key is not None or any(environ.get(name, "") for name in names.values())


def _pick(name: str, chosen: str | None, ring: Mapping[str, bytes]) -> str:
    """Without a chosen id: the only key, else ``default``. TS twin: ``pickId``."""
    if chosen is None:
        if len(ring) == 1:
            return next(iter(ring))
        if DEFAULT_KEY_ID in ring:
            return DEFAULT_KEY_ID
        raise key_error(f"set {name}: the ring holds more than one key id", name)
    if chosen not in ring:
        raise key_error(f"the {name} {chosen!r} is not a key id of the ring", name)
    return chosen


def key_ring(
    key: KeyInput | None,
    keys: Mapping[str, KeyInput] | None,
    current: str | None,
    derive_key: str | None,
    index_key: bytes | None,
) -> KeyRing:
    """Build the ring. ``key`` has the key id ``default``. No key may equal the index key."""
    ring: dict[str, bytes] = {}
    if key is not None:
        ring[DEFAULT_KEY_ID] = key_bytes(key, "key")
    for kid, value in (keys or {}).items():
        if not KEY_ID.match(kid):
            raise key_error(
                f"the key id {kid!r} must hold 1 to 64 letters, digits, _ or -", f"keys.{kid}"
            )
        if kid in ring:
            raise key_error(f"the key id {kid} is set twice, in key and in keys", f"keys.{kid}")
        ring[kid] = key_bytes(value, f"keys.{kid}")
    if not ring:
        raise key_error("set key or keys: the sealed box has no key", "key")
    for kid, raw in ring.items():
        if index_key is not None and safe_equal(raw, index_key):
            name = "key" if kid == DEFAULT_KEY_ID and key is not None else f"keys.{kid}"
            raise key_error(f"the indexKey must differ from the {name}", "indexKey")
    return KeyRing(ring, _pick("current", current, ring), _pick("deriveKey", derive_key, ring))
