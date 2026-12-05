"""Lease bookkeeping that every proxy driver shares."""

from __future__ import annotations

import hashlib
import re
import secrets
import uuid
from collections.abc import Callable, Collection, Sequence
from datetime import datetime, timedelta

from launchwright.kernel import LaunchwrightError, SystemClock
from launchwright.proxy.drivers.proxy.contract import Lease, Proxy, ProxyFault

_ALNUM = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"
_COUNTRY = re.compile(r"[A-Za-z]{2}")

type Clock = Callable[[], datetime]


def utc_now() -> datetime:
    return SystemClock().now()


def session_key(length: int = 8) -> str:
    """A random key of letters and digits, for a provider session."""
    return "".join(secrets.choice(_ALNUM) for _ in range(length))


def lease_id(prefix: str) -> str:
    """A random lease id with a name as prefix."""
    return f"{prefix}:{uuid.uuid4()}"


def stable_index(identity: str, size: int) -> int:
    """A stable index for an identity in a list of ``size`` items. The TS side gives the same."""
    digest = hashlib.sha256(identity.encode()).digest()
    return int.from_bytes(digest[:4], "big") % size


def check_lease_options(identity: str, country: str | None) -> str | None:
    """Check the lease options that every driver checks. Return the upper-case country."""
    if not isinstance(identity, str) or not 1 <= len(identity) <= 200:
        raise LaunchwrightError(
            "proxy.identity.invalid", "A lease needs an identity of 1 to 200 characters"
        )
    if country is None:
        return None
    if not _COUNTRY.fullmatch(country):
        raise LaunchwrightError(
            "proxy.country.invalid", f"Country '{country}' is not an ISO 3166-1 alpha-2 code"
        )
    return country.upper()


def pick_proxy(
    driver: str,
    inventory: Sequence[Proxy],
    identity: str,
    sticky: bool,
    *,
    country: str | None = None,
    exclude: Collection[str] = (),
    taken: Collection[str] = (),
) -> Proxy:
    """Pick a proxy of an inventory for an identity, as the TS ``pickProxy`` does.

    Skip ``exclude`` and other countries, and prefer proxies no other identity holds. A sticky
    pick is stable for the identity; a rotating pick is random. Raise a TRANSIENT
    ``proxy.<driver>.exhausted`` when no proxy is left.
    """
    wanted = country.upper() if country is not None else None
    candidates = sorted(
        (p for p in inventory if p.id not in exclude and (wanted is None or p.country == wanted)),
        key=lambda p: p.id,
    )
    free = [p for p in candidates if p.id not in taken]
    pool = free or candidates
    if not pool:
        raise ProxyFault(
            f"proxy.{driver}.exhausted",
            f"{driver} has no proxy left for this lease",
            "TRANSIENT",
            context={"driver": driver, "country": wanted, "excluded": len(exclude)},
        )
    index = stable_index(identity, len(pool)) if sticky else secrets.randbelow(len(pool))
    return pool[index]


class LeaseBook:
    """The sticky leases that one driver holds, by identity. An expired lease drops on read."""

    def __init__(self, now: Clock | None = None) -> None:
        self._now = now or utc_now
        self._by_identity: dict[str, Lease] = {}

    def held(
        self, identity: str, *, country: str | None = None, exclude: Collection[str] = ()
    ) -> Lease | None:
        lease = self._by_identity.get(identity)
        if lease is None:
            return None
        if lease.expires_at is not None and lease.expires_at <= self._now():
            del self._by_identity[identity]
            return None
        if lease.proxy.id in exclude:
            return None
        if (
            country is not None
            and lease.proxy.country is not None
            and lease.proxy.country != country.upper()
        ):
            return None
        return lease

    def hold(self, lease: Lease) -> Lease:
        if lease.sticky:
            self._by_identity[lease.identity] = lease
        return lease

    def drop(self, lease: Lease) -> None:
        current = self._by_identity.get(lease.identity)
        if current is not None and current.id == lease.id:
            del self._by_identity[lease.identity]

    def taken_by(self, identity: str | None = None) -> set[str]:
        """The proxy ids of every held lease, except the leases of ``identity``."""
        return {lease.proxy.id for who, lease in self._by_identity.items() if who != identity}

    def make(
        self, identity: str, sticky: bool, proxy: Proxy, *, ttl: timedelta | None = None
    ) -> Lease:
        created = self._now()
        return Lease(
            id=lease_id(proxy.profile),
            profile=proxy.profile,
            identity=identity,
            sticky=sticky,
            proxy=proxy,
            created_at=created,
            expires_at=created + ttl if ttl is not None else None,
        )
