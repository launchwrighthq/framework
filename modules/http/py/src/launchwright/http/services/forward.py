"""The actor that a Node forward route signs.

``x-lw-actor`` is base64url of the JSON ``{userId, sessionId, tenantId}``, with ``via`` when the
actor has one and ``scopes`` (the leaves of an API key) for a key. ``x-lw-actor-sig`` is
``t=<unix seconds>,v1=<hex HMAC-SHA256>`` over ``<t>\\n<METHOD>\\n<path with query>\\n<actor>``.
An actor with ``scopes`` signs the same message under ``v2``, so a verifier of 0.6 refuses it.
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import json
import re
from dataclasses import dataclass
from typing import Any, Literal

from launchwright.http.services.errors import HttpError
from launchwright.http.settings import FORWARD_KEY_MIN
from launchwright.kernel import LaunchwrightError, safe_equal

ACTOR_HEADER = "x-lw-actor"
SIGNATURE_HEADER = "x-lw-actor-sig"
MAX_AGE_S = 30
"""A signature older or newer than this many seconds is refused."""

type SignatureVersion = Literal["v1", "v2"]

_SIGNATURE = re.compile(r"^t=(\d{1,12}),(v1|v2)=([0-9a-f]{64})$")
_BASE64URL = re.compile(r"^[A-Za-z0-9_-]+$")


@dataclass(frozen=True)
class ForwardActor:
    """The signed-in user of a forwarded request.

    ``session_id`` None: the actor has no session. ``tenant_id`` None: no tenant. ``via``: the
    guard that made the actor on Node, such as ``session`` or ``api-key``. ``scopes``: the
    permission leaves of an API key, else None.
    """

    user_id: str
    session_id: str | None
    tenant_id: str | None
    via: str | None = None
    scopes: tuple[str, ...] | None = None


def _refuse(code: str, message: str) -> HttpError:
    return HttpError(401, code, message)


def check_key(key: str) -> None:
    """Raise ``http.forward.key`` for a key shorter than ``FORWARD_KEY_MIN``."""
    if len(key) < FORWARD_KEY_MIN:
        raise LaunchwrightError(
            "http.forward.key",
            f"the forward signing key must be {FORWARD_KEY_MIN} characters or more",
            context={"length": len(key)},
        )


def sign_actor(
    key: str, method: str, target: str, actor: str, at: int, *, version: SignatureVersion = "v1"
) -> str:
    """The ``x-lw-actor-sig`` value for ``actor`` at unix second ``at``.

    ``target`` is the path with the query, as the request line holds it. ``version`` is ``v2``
    for an actor with ``scopes``. Raises ``http.forward.key`` for a key shorter than
    ``FORWARD_KEY_MIN``.
    """
    check_key(key)
    message = f"{at}\n{method.upper()}\n{target}\n{actor}".encode()
    digest = hmac.new(key.encode(), message, hashlib.sha256).hexdigest()
    return f"t={at},{version}={digest}"


def _text(data: dict[str, Any], name: str) -> str | None:
    value = data.get(name)
    if value is not None and not (isinstance(value, str) and value):
        raise _refuse("http.actor.invalid", f"x-lw-actor {name} is not a string")
    return value


def _scopes(data: dict[str, Any]) -> tuple[str, ...] | None:
    if "scopes" not in data:
        return None
    value = data["scopes"]
    if not isinstance(value, list) or not all(isinstance(s, str) and s for s in value):
        raise _refuse("http.actor.invalid", "x-lw-actor scopes is not a list of leaves")
    return tuple(value)


def _decode(actor: str) -> ForwardActor:
    if not _BASE64URL.match(actor):
        raise _refuse("http.actor.invalid", "x-lw-actor is not base64url")
    try:
        data: Any = json.loads(base64.urlsafe_b64decode(actor + "=" * (-len(actor) % 4)))
    except (binascii.Error, UnicodeDecodeError, ValueError) as cause:
        raise _refuse("http.actor.invalid", "x-lw-actor is not JSON") from cause
    if not isinstance(data, dict):
        raise _refuse("http.actor.invalid", "x-lw-actor is not a JSON object")
    user = data.get("userId")
    if not (isinstance(user, str) and user):
        raise _refuse("http.actor.invalid", "x-lw-actor needs userId")
    return ForwardActor(
        user_id=user,
        session_id=_text(data, "sessionId"),
        tenant_id=_text(data, "tenantId"),
        via=_text(data, "via"),
        scopes=_scopes(data),
    )


def verify_actor(
    key: str,
    method: str,
    target: str,
    actor: str | None,
    signature: str | None,
    now: float,
) -> ForwardActor:
    """The actor of a forwarded request, after the signature and age checks.

    Raises ``HttpError`` 401: ``http.actor.missing``, ``http.actor.signature``,
    ``http.actor.expired`` or ``http.actor.invalid``. The signature is checked before the actor
    is decoded. An actor with ``scopes`` under a ``v1`` signature is ``http.actor.invalid``.
    Raises ``http.forward.key`` for a key shorter than ``FORWARD_KEY_MIN``.
    """
    check_key(key)
    if not actor or not signature:
        raise _refuse("http.actor.missing", "the request has no signed actor")
    match = _SIGNATURE.match(signature)
    if match is None:
        raise _refuse("http.actor.signature", "x-lw-actor-sig is malformed")
    at = int(match.group(1))
    version: SignatureVersion = "v2" if match.group(2) == "v2" else "v1"
    if not safe_equal(sign_actor(key, method, target, actor, at, version=version), signature):
        raise _refuse("http.actor.signature", "x-lw-actor-sig does not match")
    if abs(now - at) > MAX_AGE_S:
        raise _refuse("http.actor.expired", f"the actor signature is more than {MAX_AGE_S} s old")
    decoded = _decode(actor)
    if decoded.scopes is not None and version == "v1":
        raise _refuse("http.actor.invalid", "an actor with scopes needs a v2 signature")
    return decoded
