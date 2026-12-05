"""``assign()``: the allocation steps on the pool tables. The steps are those of the TS
``Allocator``."""

from __future__ import annotations

import copy
import logging
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Literal

from launchwright.kernel import Clock, LaunchwrightError
from launchwright.proxy.drivers.proxy.contract import FaultScope, Proxy, ProxyFault
from launchwright.proxy.services.assignment_store import (
    AssignmentRow,
    AssignmentStore,
    OldRow,
    ReleaseReason,
)
from launchwright.proxy.services.breaker import BreakerState, CircuitBreaker, Passage
from launchwright.proxy.services.claim import ClaimContext, ClaimFilter, default_claim_filter
from launchwright.proxy.services.events import ProxyEvents
from launchwright.proxy.services.exit_rows import ExitRow, SecretBox, endpoint_of, values_of
from launchwright.proxy.services.exit_store import ExitStore
from launchwright.proxy.services.profiles import ProxyProfiles
from launchwright.proxy.services.rank import Candidate, rank_candidates
from launchwright.proxy.services.routes import TaskRoute
from sqlalchemy.ext.asyncio import AsyncConnection

#: Country codes outside the centroid table that this process has logged. Each replica logs a
#: code once; the set changes no answer.
_LOGGED_COUNTRIES: set[str] = set()


@dataclass(frozen=True)
class Assignment:
    """One live use of an exit by one holder in one task. ``exit_id`` is the ``proxy.exits`` row
    id ``<profile>:<external_id>``; ``expires_at`` is the end of a minted session."""

    id: int
    holder: str
    task: str
    profile: str
    exit_id: str
    exit: Proxy
    assigned_at: datetime
    expires_at: datetime | None = None


@dataclass(frozen=True)
class Attempt:
    """One profile of the chain that gave no exit, and why."""

    profile: str
    outcome: Literal["blocked", "empty", "SESSION", "PROVIDER", "TRANSIENT"]
    reason: str


@dataclass
class _Mint:
    values: dict[str, Any]
    endpoint: Proxy


@dataclass(frozen=True)
class _Dropped:
    """A live row that ``assign`` replaces or releases, and why."""

    row: AssignmentRow
    reason: ReleaseReason


@dataclass
class _Run:
    """The state of one ``assign`` call."""

    route: TaskRoute
    holder: str
    subject: str | None
    now: datetime
    states: dict[str, BreakerState] = field(default_factory=dict)
    attempts: list[Attempt] = field(default_factory=list)
    excluded: set[str] = field(default_factory=set)


def assignment_of(row: AssignmentRow, exit_row: ExitRow, box: SecretBox) -> Assignment:
    return Assignment(
        id=row.id,
        holder=row.holder,
        task=row.task,
        profile=exit_row.profile,
        exit_id=exit_row.id,
        exit=endpoint_of(exit_row, box),
        assigned_at=row.assigned_at,
        expires_at=exit_row.expires_at,
    )


class Allocator:
    def __init__(
        self,
        *,
        store: AssignmentStore,
        exits: ExitStore,
        profiles: ProxyProfiles,
        breaker: CircuitBreaker,
        box: SecretBox,
        clock: Clock,
        log: logging.Logger,
        claim_filter: ClaimFilter = default_claim_filter,
        events: ProxyEvents | None = None,
    ) -> None:
        self._store = store
        self._exits = exits
        self._profiles = profiles
        self._breaker = breaker
        self._box = box
        self._clock = clock
        self._log = log
        self._claim_filter = claim_filter
        self._events = events or ProxyEvents(None)

    def on(self, conn: AsyncConnection | None) -> Allocator:
        """This allocator with every query in the transaction of ``conn``, or itself."""
        if conn is None:
            return self
        bound = copy.copy(self)
        bound._store = self._store.on(conn)
        bound._exits = self._exits.on(conn)
        bound._events = self._events.on(conn)
        return bound

    async def assign(
        self, route: TaskRoute, holder: str, *, country: str | None, subject: str | None
    ) -> Assignment | None:
        """The allocation steps. A lost race raises; the pool retries once."""
        run = _Run(route, holder, subject, self._clock.now())
        live = await self._store.live(route.task, holder)
        old: _Dropped | None = None
        same_country: str | None = None
        if live is not None:
            reason = await self._drop_reason(live[1], run)
            if reason is None:
                return assignment_of(live[0], live[1], self._box)
            old = _Dropped(live[0], reason)
            if reason == "exit_expired":
                same_country = live[1].country
        target = country or same_country or route.country
        for p in route.chain:
            run.states[p] = await self._breaker.state(p)
            if run.states[p] == "open":
                run.excluded.add(p)
                reason_text = "the breaker is open after a PROVIDER fault"
                run.attempts.append(Attempt(p, "blocked", reason_text))
        candidates = await self._candidates(run)
        previous_ip = await self._store.previous_ip(route.task, holder)
        while True:
            ranking = rank_candidates(
                [c for c in candidates if c.profile not in run.excluded],
                route.chain,
                target=target,
                strict_country=route.strict_country,
                previous_ip=previous_ip,
            )
            self._log_unknown(ranking.unknown)
            if not ranking.ranked:
                break
            written = await self._take(run, ranking.ranked[0], ranking.country, old)
            if written is not None:
                return written
        await self._none(run, old, target)
        return None

    async def _take(
        self, run: _Run, winner: Candidate, country: str | None, old: _Dropped | None
    ) -> Assignment | None:
        """Write the winner, or exclude its profile and return None."""
        profile = winner.profile
        passage: Passage = "pass"
        if run.states.get(profile) == "half-open":
            passage = await self._breaker.acquire(profile)
        if passage == "blocked":
            run.excluded.add(profile)
            run.attempts.append(
                Attempt(profile, "blocked", "another caller holds the half-open probe")
            )
            return None
        mint: _Mint | None = None
        exit_id = winner.exit_id
        if exit_id is None:
            try:
                mint = await self._mint(profile, run, winner.country or country)
            except ProxyFault as e:
                await self._breaker.report(profile, e.scope)
                run.excluded.add(profile)
                run.attempts.append(Attempt(profile, e.scope, e.message))
                return None
            exit_id = str(mint.values["id"])
        endpoint = mint.endpoint if mint else endpoint_of(await self._exit_row(exit_id), self._box)
        if passage == "probe" and not await self._probe_passes(profile, endpoint, run):
            run.excluded.add(profile)
            return None
        written = await self._store.write(
            task=run.route.task,
            holder=run.holder,
            exit_id=exit_id,
            now=run.now,
            mint=mint.values if mint else None,
            max_per_exit=run.route.max_per_exit,
            old=None if old is None else OldRow(old.row.id, old.reason),
        )
        if old is not None and written.old_released:
            await self._events.released(old.row, old.reason)
        await self._events.created(written.row)
        return assignment_of(written.row, await self._exit_row(exit_id), self._box)

    async def _drop_reason(self, exit_row: ExitRow, run: _Run) -> ReleaseReason | None:
        """Step 2: why a live assignment must go, or None when it stays."""
        if not exit_row.valid:
            return "exit_invalid"
        if exit_row.expires_at is not None and exit_row.expires_at <= run.now:
            return "exit_expired"
        if exit_row.profile not in run.route.chain:
            return "chain_changed"
        if await self._store.banned(exit_row.id, run.route.task, run.subject):
            return "banned"
        return None

    async def _candidates(self, run: _Run) -> list[Candidate]:
        """Step 4: the exits of the inventory profiles that pass the claim filter, and one
        session per gateway profile."""
        route = run.route
        inventory = [p for p in route.chain if self._profiles.is_inventory(p)]
        rows = await self._store.candidates(route.task, inventory, run.subject, run.now)
        ctx = ClaimContext(route, run.holder, run.subject, run.now)
        listed = [
            Candidate(
                exit_id=r.exit.id,
                profile=r.exit.profile,
                country=r.exit.country,
                exit_ip=r.exit.exit_ip,
                load=r.load,
                last_seen_at=r.exit.last_seen_at,
            )
            for r in rows
        ]
        out = [c for c in listed if self._claim_filter(c, ctx)]
        for p in route.chain:
            if p in inventory:
                continue
            serves = getattr(self._profiles.get(p), "countries", None)
            out.append(
                Candidate(
                    exit_id=None,
                    profile=p,
                    country=None,
                    exit_ip=None,
                    load=0,
                    last_seen_at=None,
                    serves=tuple(serves) if serves is not None else None,
                )
            )
        return out

    async def _mint(self, profile: str, run: _Run, country: str | None) -> _Mint:
        """A sticky session of a gateway or mobile profile, as a new exit row."""
        driver = self._profiles.get(profile)
        exclude = await self._store.taken_sessions(profile, run.route.task, run.subject, run.now)
        lease = await driver.lease(run.holder, True, country=country, exclude=exclude)
        # The row holds the session from now on, so the driver forgets it.
        await driver.release(lease)
        values = values_of(
            lease.proxy,
            self._box,
            now=run.now,
            plan=getattr(driver, "plan", None),
            expires_at=lease.expires_at,
        )
        return _Mint(values, lease.proxy)

    async def _probe_passes(self, profile: str, endpoint: Proxy, run: _Run) -> bool:
        """The half-open probe of a profile, on the exit of the winner."""
        result = await self._profiles.get(profile).probe(endpoint)
        fault: FaultScope = result.fault or "TRANSIENT"
        await self._breaker.report(profile, "ok" if result.ok else fault)
        if not result.ok:
            reason = result.reason or "the half-open probe failed"
            run.attempts.append(Attempt(profile, fault, reason))
        return result.ok

    async def _exit_row(self, exit_id: str) -> ExitRow:
        row = await self._exits.get(exit_id)
        if row is None:
            raise LaunchwrightError(
                "proxy.exit.unknown", f"No proxy exit {exit_id}", context={"exit": exit_id}
            )
        return row

    async def _none(self, run: _Run, old: _Dropped | None, country: str | None) -> None:
        """Step 10: release the dropped row and answer None, or raise ``proxy.unavailable``."""
        route = run.route
        if old is not None and await self._store.release_row(old.row.id, old.reason, run.now):
            await self._events.released(old.row, old.reason)
        tried = {a.profile for a in run.attempts}
        for p in route.chain:
            if p in tried:
                continue
            reason = (
                f"no free exit in {country} or a near country"
                if country is not None
                else "no free exit"
            )
            run.attempts.append(Attempt(p, "empty", reason))
        if not route.required:
            return None
        scope: FaultScope = (
            "PROVIDER"
            if all(a.outcome in ("blocked", "PROVIDER") for a in run.attempts)
            else "TRANSIENT"
        )
        context: dict[str, Any] = {
            "task": route.task,
            "holder": run.holder,
            "attempts": [a.__dict__ for a in run.attempts],
        }
        if country is not None:
            context["country"] = country
        raise ProxyFault(
            "proxy.unavailable",
            f'No proxy profile of task "{route.task}" gave an exit '
            f"(tried {', '.join(route.chain)})",
            scope,
            context=context,
        )

    def _log_unknown(self, codes: tuple[str, ...]) -> None:
        for code in codes:
            if code in _LOGGED_COUNTRIES:
                continue
            _LOGGED_COUNTRIES.add(code)
            self._log.warning("proxy.geo.unknown", extra={"country": code})
