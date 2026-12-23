"""The named policies and ``take``. The TS twin is ``services/limiter.mts``."""

from __future__ import annotations

import hashlib
import ipaddress
import logging
import re
import time
from collections.abc import Callable, Mapping
from dataclasses import dataclass, replace
from typing import Literal
from urllib.parse import quote

from launchwright.kernel import LaunchwrightError
from launchwright.ratelimit.drivers.store.contract import TRANSACTION, RateStoreDriver
from launchwright.ratelimit.services.algorithm import (
    ALGORITHM_TAG,
    Algorithm,
    Step,
    StepResult,
    outcome,
    step,
)
from launchwright.ratelimit.services.facts import error_facts
from launchwright.ratelimit.services.stores import RateStoreManager
from launchwright.ratelimit.settings import RatelimitSettings, default_on_store_error
from sqlalchemy.ext.asyncio import AsyncConnection

Subject = Mapping[str, str | None]

URI_SAFE = "!*'()"
"""With these, ``quote`` encodes the same characters as JS ``encodeURIComponent``."""


@dataclass(frozen=True)
class Policy:
    name: str
    algorithm: Algorithm
    limit: int
    window_ms: int
    capacity: int
    by: tuple[str, ...]
    on_store_error: Literal["allow", "deny"]
    store: str
    on_missing: Literal["throw", "skip"] = "throw"
    hash: bool = False

    def step(self, cost: int = 1) -> Step:
        return Step(self.algorithm, self.limit, self.window_ms, self.capacity, cost)

    def with_limit(self, limit: int | None) -> Policy:
        """The policy with the limit of one call. A configured burst stays the capacity."""
        if limit is None or limit == self.limit:
            return self
        burst_set = self.algorithm == "token-bucket" and self.capacity != self.limit
        return replace(self, limit=limit, capacity=self.capacity if burst_set else limit)


@dataclass(frozen=True)
class Take:
    """The answer of one take. ``reset_at`` and ``retry_after_ms`` are milliseconds."""

    ok: bool
    policy: str
    limit: int
    remaining: int
    reset_at: int
    retry_after_ms: int
    skipped: bool = False
    """True when the subject lacked a field under ``on_missing: skip``. Nothing was counted."""


_PREFIXED = re.compile(r"^(.+)/(\d{1,3})$")


def _field_value(by: str, subject: Subject) -> str | None:
    """The value of one ``by`` field. ``ip/64`` keys an IPv6 address by its /64, as TS does."""
    m = _PREFIXED.match(by)
    field, bits = (m.group(1), min(128, int(m.group(2)))) if m else (by, None)
    value = subject.get(field)
    if value is None or value.strip() == "":
        return None
    if bits is None:
        return value
    try:
        ip = ipaddress.ip_address(value.strip("[]"))
    except ValueError:
        return value
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        return str(ip.ipv4_mapped)
    if isinstance(ip, ipaddress.IPv4Address):
        return str(ip)
    network = ipaddress.IPv6Network((ip, bits), strict=False)
    return f"{network.network_address}/{bits}"


def missing_fields(by: tuple[str, ...], subject: Subject) -> list[str]:
    """The ``by`` fields that ``subject`` lacks."""
    return [f for f in by if _field_value(f, subject) is None]


def subject_part(by: tuple[str, ...], subject: Subject) -> str | None:
    """Each ``by`` field gives its value, URI-encoded, joined with ``:``. The same as TS.

    ``None`` when a field is missing or empty, so subjects without a field never share a bucket.
    """
    values = [_field_value(f, subject) for f in by]
    if any(v is None for v in values):
        return None
    return ":".join(quote(v or "", safe=URI_SAFE) for v in values)


def hash_part(part: str) -> str:
    """The SHA-256 of the subject part in lower-case hex, the same as TS ``hashPart``."""
    return hashlib.sha256(part.encode("utf-8")).hexdigest()


class RateLimiter:
    """``take(name, subject)`` charges the bucket of the subject in the policy's store.

    A store outage gives the ``on_store_error`` answer of the policy and one log line per
    ``log_interval_ms`` per store.
    """

    def __init__(
        self,
        settings: RatelimitSettings,
        stores: RateStoreManager,
        logger: logging.Logger | None = None,
        *,
        now: Callable[[], int] | None = None,
    ) -> None:
        self.settings = settings
        self.stores = stores
        self._logger = logger or logging.getLogger("launchwright.ratelimit")
        self._now = now or (lambda: time.time_ns() // 1_000_000)
        self._warned: dict[str, tuple[int, int]] = {}
        self._policies: dict[str, Policy] = {}
        for name, p in settings.policies.items():
            self._policies[name] = Policy(
                name=name,
                algorithm=p.algorithm,
                limit=p.limit,
                window_ms=p.window_ms,
                capacity=(p.burst or p.limit) if p.algorithm == "token-bucket" else p.limit,
                by=tuple(p.by),
                on_store_error=p.on_store_error or default_on_store_error(name),
                store=p.store or settings.store or stores.config.default,
                on_missing=p.on_missing,
                hash=p.hash,
            )

    def has(self, name: str) -> bool:
        return name in self._policies

    def policy(self, name: str) -> Policy:
        found = self._policies.get(name)
        if found is None:
            raise LaunchwrightError(
                "ratelimit.policy.unknown",
                f'No rate limit policy "{name}". Add it to ratelimit.policies.',
                context={"policy": name},
            )
        return found

    def key_of(self, p: Policy, subject: Subject) -> str:
        """``rl:<policy>:<algorithm>:<subject>``, the same key as TS.

        Raises ``ratelimit.subject.missing`` when the subject lacks a ``by`` field.
        """
        part = subject_part(p.by, subject)
        if part is None:
            missing = missing_fields(p.by, subject)
            raise LaunchwrightError(
                "ratelimit.subject.missing",
                f'Rate limit policy "{p.name}" needs the subject fields {", ".join(missing)}.',
                context={"policy": p.name, "missing": missing},
            )
        return f"rl:{p.name}:{ALGORITHM_TAG[p.algorithm]}:{hash_part(part) if p.hash else part}"

    def _skips(self, p: Policy, subject: Subject) -> bool:
        return p.on_missing == "skip" and subject_part(p.by, subject) is None

    def _skip(self, p: Policy, subject: Subject, now: int) -> Take:
        self._logger.warning(
            "ratelimit.subject.skipped",
            extra={"policy": p.name, "missing": missing_fields(p.by, subject)},
        )
        return Take(True, p.name, p.capacity, p.capacity, now + p.window_ms, 0, skipped=True)

    def _call(self, name: str, cost: int, limit: int | None) -> Policy:
        """The policy ``name`` for one call, after the checks of its cost and its limit."""
        if cost < 1:
            raise LaunchwrightError(
                "ratelimit.cost", f"A take costs a positive integer, not {cost}."
            )
        if limit is not None and limit < 0:
            raise LaunchwrightError(
                "ratelimit.limit", f"The limit of a take is an integer of 0 or more, not {limit}."
            )
        return self.policy(name).with_limit(limit)

    async def take(
        self,
        name: str,
        subject: Subject,
        *,
        cost: int = 1,
        limit: int | None = None,
        conn: AsyncConnection | None = None,
    ) -> Take:
        """Charge the bucket of ``subject`` under policy ``name``.

        ``limit`` replaces the limit of the policy for this call, on the same bucket. A limit of 0
        refuses before the store, so a store outage cannot open it.

        With ``conn``, the take runs on that connection and commits or rolls back with the
        transaction of the caller. A store without the ``transaction`` capability raises
        ``ratelimit.store.capability``, and a store failure raises instead of the
        ``on_store_error`` answer.
        """
        p = self._call(name, cost, limit)
        s = p.step(cost)
        now = self._now()
        if p.limit == 0:
            return _refusal(p, 0, now)
        if self._skips(p, subject):
            return self._skip(p, subject, now)
        key = self.key_of(p, subject)
        store = self._store_of(p, conn)
        try:
            result = await store.take(key, s, now)
        except Exception as error:  # noqa: BLE001 - an outage gives the policy's answer
            return self._failed(p, store, error, now, conn)
        return self._answer(p, s, result, now)

    async def peek(
        self,
        name: str,
        subject: Subject,
        *,
        cost: int = 1,
        limit: int | None = None,
        conn: AsyncConnection | None = None,
    ) -> Take:
        """The answer that a take with these options would give. With ``conn``, it reads on it."""
        p = self._call(name, cost, limit)
        s = p.step(cost)
        now = self._now()
        if p.limit == 0:
            return _refusal(p, 0, now)
        if self._skips(p, subject):
            return self._skip(p, subject, now)
        key = self.key_of(p, subject)
        store = self._store_of(p, conn)
        try:
            state = await store.peek(key, s, now)
        except Exception as error:  # noqa: BLE001 - an outage gives the policy's answer
            return self._failed(p, store, error, now, conn)
        current = step(p.step(0), state, now)
        would = step(s, current.state, now)
        return self._answer(p, s, StepResult(would.ok, current.state), now)

    async def reset(self, name: str, subject: Subject) -> None:
        p = self.policy(name)
        await self.stores.driver(p.store).reset(self.key_of(p, subject))

    def _store_of(self, p: Policy, conn: AsyncConnection | None) -> RateStoreDriver:
        """The store of ``p``, bound to ``conn`` when one is given."""
        store = self.stores.driver(p.store)
        if conn is None:
            return store
        bind = getattr(store, "in_transaction", None)
        if not store.supports(TRANSACTION) or bind is None:
            raise LaunchwrightError(
                "ratelimit.store.capability",
                f'Store "{p.store}" cannot run in the transaction of the caller. '
                "Use the database store.",
                context={"store": p.store, "policy": p.name},
            )
        bound: RateStoreDriver = bind(conn)
        return bound

    @staticmethod
    def _answer(p: Policy, s: Step, result: StepResult, now: int) -> Take:
        o = outcome(s, result, now)
        return Take(result.ok, p.name, p.capacity, o.remaining, o.reset_at, o.retry_after_ms)

    def _failed(
        self,
        p: Policy,
        store: RateStoreDriver,
        error: Exception,
        now: int,
        conn: AsyncConnection | None,
    ) -> Take:
        if conn is not None:
            # A failed statement aborts the transaction of the caller: an answer would hide it.
            raise error
        at, skipped = self._warned.get(store.name, (None, 0))
        if at is None or now - at >= self.settings.log_interval_ms:
            facts = error_facts(error)
            self._logger.warning(
                "ratelimit.store.unavailable",
                extra={
                    "store": store.name,
                    "policy": p.name,
                    "answer": p.on_store_error,
                    "code": error.code
                    if isinstance(error, LaunchwrightError)
                    else "ratelimit.store.error",
                    # Never the message: a driver message can hold the bucket key.
                    "error_class": facts.error_class,
                    "error_code": facts.error_code,
                    "skipped": skipped,
                },
            )
            self._warned[store.name] = (now, 0)
        else:
            self._warned[store.name] = (at, skipped + 1)
        if p.on_store_error == "allow":
            return Take(True, p.name, p.capacity, p.capacity, now + p.window_ms, 0)
        return _refusal(p, p.capacity, now)


def _refusal(p: Policy, limit: int, now: int) -> Take:
    """The answer of a policy that lets nothing pass: one window to wait, at most a minute."""
    wait = min(p.window_ms, 60_000)
    return Take(False, p.name, limit, 0, now + wait, wait)
