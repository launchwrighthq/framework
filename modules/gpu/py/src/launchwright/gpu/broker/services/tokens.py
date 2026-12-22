"""The broker token of a host: ``lwb.<host id>.<secret>``.

The fleet mints one token per host when it rents the host. The host gets the token and nothing
else of the project. Only the sha256 of the secret is stored. ``verify`` compares it with
``safe_equal``. A host whose row is not live has no valid token, so a release revokes it.
"""

from __future__ import annotations

import hashlib
import secrets
from collections.abc import Awaitable, Callable
from dataclasses import dataclass

from launchwright.kernel import LaunchwrightError, safe_equal

from ...services.store import FleetStore, HostRecord

PREFIX = "lwb"


@dataclass(frozen=True)
class MintedToken:
    token: str
    digest: str


def digest(secret: str) -> str:
    return hashlib.sha256(secret.encode()).hexdigest()


def mint(host_id: str) -> MintedToken:
    if "." in host_id or not host_id:
        raise LaunchwrightError("gpu.token.host", "a host id has no dot", context={"host": host_id})
    secret = secrets.token_urlsafe(32)
    return MintedToken(f"{PREFIX}.{host_id}.{secret}", digest(secret))


class TokenRefused(LaunchwrightError):
    """One error for every reason, so a caller cannot tell an unknown host from a bad secret."""

    def __init__(self, reason: str) -> None:
        super().__init__(
            "gpu.token.refused", "the broker token is refused", context={"reason": reason}
        )


def _unknown(store: FleetStore) -> TokenRefused:
    """The refusal of a host that ``store`` does not hold. The reason goes to the log only."""
    if store.environment is not None:
        return TokenRefused(f"unknown host in environment {store.environment}")
    return TokenRefused(
        "unknown host; the broker store has no environment, so it sees no host of a named fleet: "
        "build it with environment=<gpu.fleet.environment>"
    )


async def verify(
    store: FleetStore,
    token: str,
    claim: Callable[[HostRecord], Awaitable[HostRecord | None]] | None = None,
) -> HostRecord:
    """The live host of a token. Raise ``TokenRefused``. ``claim`` gives a host whose row has no
    environment to the environment of ``store``, or returns None. It runs only for a valid token."""
    parts = token.split(".")
    if len(parts) != 3 or parts[0] != PREFIX or not parts[1] or not parts[2]:
        raise TokenRefused("malformed")
    host = await store.get_host(parts[1])
    unclaimed = host is None and claim is not None
    if unclaimed:
        host = next((row for row in await store.unclaimed() if row.id == parts[1]), None)
    if host is None:
        raise _unknown(store)
    if not safe_equal(digest(parts[2]), host.token_digest):
        raise TokenRefused("bad secret")
    if not host.live:
        raise TokenRefused("host released")
    if unclaimed and claim is not None:
        host = await claim(host)
        if host is None:
            raise _unknown(store)
    return host
