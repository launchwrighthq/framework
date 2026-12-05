"""``ProxyPool``: one service for profiles, tasks, exits, assignments and bans. It runs
the steps of the TS ``ProxyPool`` on the same tables, so both languages share one pool."""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass, replace

from launchwright.kernel import Clock, EventBus, LaunchwrightError, SystemClock
from launchwright.proxy.drivers.proxy.contract import (
    FaultScope,
    Lease,
    ProbeResult,
    ProxyFault,
    missing_capability,
)
from launchwright.proxy.services.allocator import Allocator, Assignment, assignment_of
from launchwright.proxy.services.assignment_store import AssignmentStore, LoadRow
from launchwright.proxy.services.breaker import (
    BreakerState,
    BreakerStore,
    CircuitBreaker,
    outcome_of,
)
from launchwright.proxy.services.claim import ClaimFilter, default_claim_filter
from launchwright.proxy.services.events import ProxyEvents
from launchwright.proxy.services.exit_rows import SecretBox, endpoint_of
from launchwright.proxy.services.exit_store import ExitStore
from launchwright.proxy.services.profiles import ProxyProfiles
from launchwright.proxy.services.redact import scrub
from launchwright.proxy.services.routes import TaskRoute, task_route
from launchwright.proxy.services.sync import ExitSync, SyncResult
from launchwright.proxy.settings import ProxySettings
from launchwright.proxy.tables import ProxyTables, proxy_tables
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine

_COUNTRY = re.compile(r"[A-Za-z]{2}")
_UNIQUE_VIOLATION = "23505"


@dataclass(frozen=True)
class ProfileStatus:
    """The counts of one profile. No address and no secret. ``exits`` counts the valid exits per
    country (``-`` for an exit without a country), ``live`` the live assignments per task."""

    profile: str
    driver: str
    breaker: BreakerState
    exits: dict[str, int]
    live: dict[str, int]
    bans: int


def _lost_race(error: BaseException) -> bool:
    if isinstance(error, IntegrityError):
        return getattr(error.orig, "sqlstate", None) == _UNIQUE_VIOLATION
    return isinstance(error, LaunchwrightError) and error.code == "proxy.assign.full"


class ProxyPool:
    """The exit pool. ``assign()`` gives a holder one exit per task, ``report()`` and
    ``ban()`` keep a refused exit out of its task, ``sync()`` writes the lists of the
    inventory profiles. The circuit breaker is per profile, key ``proxy:breaker:<profile>``
    in a shared cache. ``claim_filter`` decides which listed exits a holder may claim. ``events``
    gets each change after it commits, and a writer with ``conn`` joins its transaction."""

    def __init__(
        self,
        settings: ProxySettings,
        *,
        engine: AsyncEngine,
        box: SecretBox,
        tables: ProxyTables | None = None,
        clock: Clock | None = None,
        logger: logging.Logger | None = None,
        breaker_store: BreakerStore | None = None,
        claim_filter: ClaimFilter = default_claim_filter,
        events: EventBus | None = None,
    ) -> None:
        self.settings = settings
        self._box = box
        self._events = ProxyEvents(events)
        self._clock: Clock = clock or SystemClock()
        self._log = logger or logging.getLogger("launchwright.proxy")
        self.tables = tables or proxy_tables()
        self.profiles = ProxyProfiles(settings.profiles, self._clock.now)
        self.breaker = CircuitBreaker(
            settings.cooldown_ms, lambda: self._clock.timestamp() * 1000, breaker_store
        )
        self._assignments = AssignmentStore(engine, self.tables)
        self._exits = ExitStore(engine, self.tables)
        self._allocator = Allocator(
            store=self._assignments,
            exits=self._exits,
            profiles=self.profiles,
            breaker=self.breaker,
            box=box,
            clock=self._clock,
            log=self._log,
            claim_filter=claim_filter,
            events=self._events,
        )
        self._syncer = ExitSync(
            profiles=self.profiles,
            exits=self._exits,
            breaker=self.breaker,
            box=box,
            clock=self._clock,
            log=self._log,
        )

    async def aclose(self) -> None:
        """Close every built driver that holds a client."""
        await self.profiles.aclose()

    def route(self, task: str) -> TaskRoute:
        """The route of a task. Raise ``proxy.task.unrouted``."""
        return task_route(self.settings, task)

    async def assign(
        self,
        holder: str,
        task: str,
        *,
        country: str | None = None,
        subject: str | None = None,
        conn: AsyncConnection | None = None,
    ) -> Assignment | None:
        """The live exit of ``holder`` in ``task``, or a new one. None for a
        ``direct`` task, and for a task with ``required: false`` that finds no exit. Raise
        ``proxy.task.unrouted``, ``proxy.unavailable`` (a ``ProxyFault`` with
        ``context['attempts']``) and ``proxy.assign.race``."""
        route = self.route(task)
        if not route.chain:
            return None
        if not isinstance(holder, str) or not 1 <= len(holder) <= 200:
            raise LaunchwrightError(
                "proxy.holder.invalid",
                "An assignment needs a holder of 1 to 200 characters",
                context={"task": task},
            )
        if country is not None and not _COUNTRY.fullmatch(country):
            raise LaunchwrightError(
                "proxy.country.invalid",
                f'Country "{country}" is not an ISO 3166-1 alpha-2 code',
                context={"task": task},
            )
        wanted = country.upper() if country is not None else None
        allocator = self._allocator.on(conn)
        try:
            return await allocator.assign(route, holder, country=wanted, subject=subject)
        except (IntegrityError, LaunchwrightError) as e:
            if not _lost_race(e):
                raise
        try:
            return await allocator.assign(route, holder, country=wanted, subject=subject)
        except (IntegrityError, LaunchwrightError) as e:
            if not _lost_race(e):
                raise
            raise LaunchwrightError(
                "proxy.assign.race",
                f'Two assignments of task "{task}" raced twice for one holder or one exit',
                context={"task": task},
            ) from e

    async def release(self, holder: str, task: str, *, conn: AsyncConnection | None = None) -> bool:
        """Release the live exit of ``holder`` in ``task`` as ``released``. False when there was
        none."""
        row = await self._assignments.on(conn).release(task, holder, "released", self._clock.now())
        if row is not None:
            await self._events.on(conn).released(row, "released")
        return row is not None

    async def report(
        self,
        assignment: Assignment,
        scope: FaultScope,
        *,
        reason: str,
        subject: str | None = None,
        conn: AsyncConnection | None = None,
    ) -> None:
        """What a caller saw on an assignment. ``SESSION`` bans the exit for the task
        (and the subject) and releases the assignment. ``PROVIDER`` opens the breaker of the
        profile. ``TRANSIENT`` does nothing."""
        if scope == "TRANSIENT":
            return
        a = assignment
        text = scrub(reason, [a.exit.secret()])[: self.settings.reason_max]
        if scope == "SESSION":
            await self.ban(a.exit_id, a.task, reason=text, subject=subject, conn=conn)
            if await self._assignments.on(conn).release_row(a.id, "banned", self._clock.now()):
                await self._events.on(conn).released(a, "banned")
        else:
            await self.breaker.report(a.profile, "PROVIDER")
        self._log.warning(
            "proxy.fault",
            extra={"profile": a.profile, "task": a.task, "fault": scope, "reason": text},
        )
        await self._events.on(conn).fault(a, a.profile, scope)

    async def ban(
        self,
        exit_id: str,
        task: str,
        *,
        reason: str,
        subject: str | None = None,
        conn: AsyncConnection | None = None,
    ) -> int:
        """Ban an exit for a task, and for ``subject`` only when given. A ban of the whole task
        releases its live assignments on the exit as ``banned``. Return the released count."""
        result = await self._assignments.on(conn).ban(
            exit_id, task, subject or "", reason[: self.settings.reason_max], self._clock.now()
        )
        await self._events.on(conn).banned(exit_id, task, subject or None, result)
        return len(result.released)

    async def check(self, assignment: Assignment) -> None:
        """Pass for a closed profile, raise ``proxy.provider.open`` for an open one, and probe
        the exit of a half-open one."""
        passage = await self.breaker.acquire(assignment.profile)
        if passage == "blocked":
            raise await self.breaker.open_error(assignment.profile)
        if passage == "probe":
            await self._must_pass(assignment)

    async def probe(self, assignment: Assignment) -> ProbeResult:
        """Probe the exit of an assignment, tell the breaker, and write the exit address it saw."""
        result = await self.profiles.get(assignment.profile).probe(assignment.exit)
        await self.breaker.report(assignment.profile, outcome_of(result))
        if result.ok and result.exit_ip is not None:
            await self._exits.observe(
                assignment.exit_id, result.exit_ip, result.country, self._clock.now()
            )
        if not result.ok:
            self._log.warning(
                "proxy.fault",
                extra={
                    "profile": assignment.profile,
                    "fault": result.fault or "TRANSIENT",
                    "reason": scrub(result.reason or "probe failed", [assignment.exit.secret()]),
                    "proxy": assignment.exit.redacted_url(),
                },
            )
        return result

    async def rotate(self, assignment: Assignment) -> Assignment:
        """A new exit address for the endpoint of a mobile assignment. Needs the
        capability ``rotate``."""
        driver = self.profiles.get(assignment.profile)
        rotate = getattr(driver, "rotate", None)
        if not driver.supports("rotate") or rotate is None:
            raise missing_capability(driver.name, "rotate")
        passage = await self.breaker.acquire(assignment.profile)
        if passage == "blocked":
            raise await self.breaker.open_error(assignment.profile)
        lease = Lease(
            id=str(assignment.id),
            profile=assignment.profile,
            identity=assignment.holder,
            sticky=True,
            proxy=assignment.exit,
            created_at=assignment.assigned_at,
        )
        try:
            rotated_lease: Lease = await rotate(lease)
        except ProxyFault as e:
            await self.breaker.report(assignment.profile, e.scope)
            raise
        nxt = rotated_lease.proxy
        await self._exits.rotated(
            assignment.exit_id,
            exit_ip=nxt.exit_ip,
            host=nxt.host,
            port=nxt.port,
            now=self._clock.now(),
        )
        rotated = replace(assignment, exit=nxt)
        if passage == "probe":
            await self._must_pass(rotated)
        return rotated

    async def sync(self, profile: str | None = None) -> list[SyncResult]:
        """Sync one inventory profile, or every one. Python has no schedule."""
        return await self._syncer.run(profile)

    def inventory_profiles(self) -> list[str]:
        """The profiles whose driver lists exits."""
        return self._syncer.inventory_profiles()

    async def load(self, task: str) -> list[LoadRow]:
        """The live assignments per exit inside one task, with profile and country."""
        return await self._assignments.load(task)

    async def live(self, holder: str, task: str) -> Assignment | None:
        """The live assignment of a holder in a task, without making one."""
        found = await self._assignments.live(task, holder)
        return None if found is None else assignment_of(found[0], found[1], self._box)

    async def status(self) -> list[ProfileStatus]:
        """The counts of every profile: valid exits per country, live assignments per task,
        bans."""
        counts = await self._exits.status()
        out: list[ProfileStatus] = []
        for profile in self.profiles.names():
            out.append(
                ProfileStatus(
                    profile=profile,
                    driver=self.profiles.driver_of(profile),
                    breaker=await self.breaker.state(profile),
                    exits={c or "-": n for p, c, n in counts.exits if p == profile},
                    live={t: n for p, t, n in counts.live if p == profile},
                    bans=next((n for p, n in counts.bans if p == profile), 0),
                )
            )
        return out

    async def probe_profile(self, profile: str) -> ProbeResult:
        """Probe one exit of a profile: the valid exit with the lowest id of an inventory
        profile, or a new session of a gateway profile, which the probe then ends. Raise
        ``proxy.probe.none`` without an exit."""
        driver = self.profiles.get(profile)
        if not driver.supports("inventory"):
            lease = await driver.lease(f"probe:{profile}", True)
            try:
                result = await driver.probe(lease.proxy)
                await self.breaker.report(profile, outcome_of(result))
                return result
            finally:
                await driver.release(lease)
        row = next((r for r in await self._exits.of(profile) if r.valid), None)
        if row is None:
            raise LaunchwrightError(
                "proxy.probe.none",
                f'Proxy profile "{profile}" has no valid exit; run lw proxy sync',
                context={"profile": profile},
            )
        probe = Assignment(
            id=0,
            holder=f"probe:{profile}",
            task="",
            profile=profile,
            exit_id=row.id,
            exit=endpoint_of(row, self._box),
            assigned_at=row.created_at or self._clock.now(),
        )
        return await self.probe(probe)

    async def _must_pass(self, assignment: Assignment) -> None:
        result = await self.probe(assignment)
        if not result.ok:
            raise ProxyFault(
                "proxy.probe.failed",
                f"The probe of {assignment.exit.redacted_url()} failed: "
                f"{result.reason or 'unknown'}",
                result.fault or "TRANSIENT",
                context={"profile": assignment.profile, "exit": assignment.exit_id},
            )
