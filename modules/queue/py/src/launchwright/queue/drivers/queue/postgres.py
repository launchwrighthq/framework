"""The postgres queue driver over the job table of contracts/jobs/table.json.

The TS ``postgres`` driver writes the same rows, so a TS producer and a Python worker share one
queue with no adapter. Each state change is one guarded UPDATE that names the state it leaves.
"""

from __future__ import annotations

import json
from collections.abc import Awaitable, Callable, Mapping
from contextlib import AbstractAsyncContextManager
from datetime import datetime
from typing import Any, TypedDict

import psycopg
from launchwright.kernel import BaseDriver, LaunchwrightError, SectionModel
from psycopg import sql
from psycopg.rows import DictRow
from pydantic import ConfigDict, Field
from pydantic.alias_generators import to_camel

from ...services import controls
from ...services.cleanup import CLEANUP_CHUNK, delete_in_chunks
from ...services.controls import CancelOutcome, KindPause, check_pattern
from ...services.effect_page import MAX_PAGE_LIMIT
from ...services.effect_store import PostgresEffectStore, queue_connection
from ...services.enqueue import DEDUPE_LOCK, Enqueued, build_enqueue, enqueued
from ...services.lanes import LanePattern, LaneRoutes, Lanes
from ...services.resume import RESUME_SOURCE, build_resume, event_lock
from ...services.runner import rows_psycopg, run_psycopg
from .contract import (
    DEAD_LETTER,
    DEDUPE,
    DELAY,
    MAX_RESULT_BYTES,
    NOTIFY,
    PRIORITY,
    QUEUE_SPEC_VERSION,
    TERMINAL_STATES,
    WAIT,
    ClaimAffinity,
    ClaimedJob,
    DeadJob,
    JobTable,
    KindStats,
    LeaseLossPolicy,
    LeaseLostHook,
    LostLease,
    Wake,
    WakeMessage,
    affinity_list,
    call_hook,
    check_event,
    result_json,
    state_error,
)

__all__ = [
    "DEDUPE_LOCK",
    "RESUME_SOURCE",
    "Connect",
    "PostgresConfig",
    "PostgresQueueDriver",
    "poll_only_patterns",
]

_COLUMNS = (
    "id, kind, payload, tenant_id, priority, run_at, attempts, max_attempts, last_error,"
    " dedupe_key, lease_losses, generation, state_data, affinity, trace"
)

# A job with an affinity goes only to a claim whose list holds it. A job with none goes to every
# claim without `only_affinity`. With routes, the first payload rule of the job kind whose field
# reads its value decides; else the kind must be in `plain`.
_CLAIMABLE = (
    "((affinity IS NULL AND NOT %(only_affinity)s::boolean)"
    " OR affinity = ANY(%(affinities)s::text[]))"
    " AND (%(routes)s::jsonb IS NULL OR coalesce((SELECT (r->>'take')::boolean"
    " FROM jsonb_array_elements(%(routes)s::jsonb) WITH ORDINALITY AS x(r, n)"
    " WHERE r->>'kind' = kind AND payload->>(r->>'field') = r->>'value' ORDER BY n LIMIT 1),"
    " kind = ANY(%(plain)s::text[])))"
)

# No pattern of the pauses table matches the kind. A `*` matches any text, as in TS `notPaused`.
_NOT_PAUSED = (
    "NOT EXISTS (SELECT 1 FROM {p} WHERE kind LIKE"
    " replace(replace(pattern, '_', '\\_'), '*', '%%'))"
)

type Connect = Callable[[], Awaitable[psycopg.AsyncConnection[DictRow]]]

_TABLE = r"^[a-z_][a-z0-9_]{0,62}$"


class PostgresConfig(SectionModel):
    """Config of the ``postgres`` driver.

    ``url`` is the Postgres URL; the provider takes ``db.url`` when it is absent. ``table`` is the
    physical name of the job table (the table map key ``queue.jobs``). ``inbound_table`` is the
    table ``queue.inbound``, which keeps a resume event that came before its suspend.
    ``effects_table`` is the effect ledger ``queue.effects``. ``pauses_table`` is
    ``queue.pauses``: the claim skips a kind that one of its patterns matches.
    """

    model_config = ConfigDict(extra="forbid", alias_generator=to_camel, populate_by_name=True)

    url: str = Field(min_length=1)
    table: str = Field(default="queue_jobs", pattern=_TABLE)
    inbound_table: str = Field(default="queue_inbound", pattern=_TABLE)
    effects_table: str = Field(default="queue_effects", pattern=_TABLE)
    pauses_table: str = Field(default="queue_pauses", pattern=_TABLE)


def poll_only_patterns(patterns: list[str]) -> tuple[str, ...]:
    """The kind patterns of ``pollOnly`` of a driver that sends wake messages. Raise
    ``queue.lane.pattern`` for a payload rule."""
    parsed = [LanePattern.parse("pollOnly", text) for text in patterns]
    for rule in parsed:
        if rule.field is not None:
            raise LaunchwrightError(
                "queue.lane.pattern",
                f"pollOnly pattern '{rule.text}' has a payload rule; use a kind pattern such as"
                " gpu.*",
                context={"lane": "pollOnly", "pattern": rule.text},
            )
    return tuple(rule.kind for rule in parsed)


def _claimed(row: Mapping[str, Any]) -> ClaimedJob:
    tenant = row["tenant_id"]
    return ClaimedJob(
        id=str(row["id"]),
        kind=row["kind"],
        payload=dict(row["payload"]),
        tenant_id=None if tenant is None else str(tenant),
        priority=row["priority"],
        run_at=row["run_at"],
        attempts=row["attempts"],
        max_attempts=row["max_attempts"],
        last_error=row["last_error"],
        dedupe_key=row["dedupe_key"],
        lease_losses=row["lease_losses"],
        generation=row["generation"],
        state_data=row["state_data"],
        affinity=row["affinity"],
        trace=row["trace"],
    )


class ClaimFilter(TypedDict):
    """The keyword arguments of ``claim_one`` that say which jobs a claim takes."""

    affinity: ClaimAffinity | None
    only_affinity: bool
    routes: LaneRoutes | None


def _filter(
    affinity: ClaimAffinity | None, only_affinity: bool, routes: LaneRoutes | None
) -> dict[str, Any]:
    return {
        "affinities": affinity_list(affinity),
        "only_affinity": only_affinity,
        "routes": None if routes is None else routes.as_json(),
        "plain": [] if routes is None else list(routes.plain),
    }


def _wake(row: Mapping[str, Any]) -> Wake:
    return Wake(row["kind"], str(row["id"]), row["generation"], row.get("payload"))


def _lost(row: Mapping[str, Any]) -> LostLease:
    tenant = row["tenant_id"]
    return LostLease(
        id=str(row["id"]),
        kind=row["kind"],
        payload=dict(row["payload"]),
        tenant_id=None if tenant is None else str(tenant),
        state=row["state"],
        lease_losses=row["lease_losses"],
        owner=row["lost_owner"],
    )


def _policies(policies: Mapping[str, LeaseLossPolicy] | None) -> str | None:
    """The policies as JSON, or None for "every kind by the default policy"."""
    if policies is None:
        return None
    return json.dumps({kind: {"mode": p.mode, "max": p.max_losses} for kind, p in policies.items()})


# A sweep ends each expired lease by the policy of the job kind. With policies, only
# the kinds that they name: another worker registers the other kinds and sweeps them by their own
# policy. An effect in `submitted` becomes `uncertain`. Its job waits for it unless the policy is
# `idempotent`: that job calls again with the same key, so it follows the lease loss policy. The
# lease loss gives the attempt back, and the job dies when `lease_losses` reaches the limit of
# its kind. TS `services/sweep.mts` runs the same statement.
_SWEEP = """WITH expired AS (
  SELECT j.id, j.lease_owner AS owner, j.lease_losses + 1 AS losses,
    coalesce(p.value->>'mode', 'retry') AS mode,
    coalesce((p.value->>'max')::int, 3) AS max_losses
  FROM {t} j LEFT JOIN jsonb_each(%(policies)s::jsonb) p ON p.key = j.kind
  WHERE j.state = 'running' AND j.lease_until < now()
    AND (%(policies)s::jsonb IS NULL OR p.key IS NOT NULL)
  FOR UPDATE OF j SKIP LOCKED),
effect AS (
  UPDATE {e} SET state = 'uncertain', last_error = 'lease expired',
    next_check_at = CASE WHEN policy = 'reconcile' THEN now() END
  WHERE state = 'submitted' AND job_id IN (SELECT id FROM expired)
  RETURNING id, job_id, policy),
plan AS (
  SELECT x.id, x.owner, x.losses, (x.losses >= x.max_losses) AS spent,
    (SELECT min(f.id::text) FROM effect f WHERE f.job_id = x.id AND f.policy <> 'idempotent')
      AS effect_id, x.mode
  FROM expired x),
next AS (
  SELECT id, owner, losses, spent, effect_id, CASE WHEN spent THEN 'dead'
    WHEN effect_id IS NOT NULL OR mode = 'hold' THEN 'waiting'
    WHEN mode = 'fail' THEN 'dead' ELSE 'queued' END AS state FROM plan)
UPDATE {t} j SET state = n.state, lease_losses = n.losses,
  attempts = CASE WHEN n.state = 'dead' THEN j.attempts ELSE j.attempts - 1 END,
  lease_owner = CASE WHEN n.state <> 'waiting' THEN NULL
    WHEN n.effect_id IS NOT NULL THEN 'effect.settled:' || n.effect_id
    ELSE 'job.held:' || j.id END,
  lease_until = NULL,
  run_at = CASE WHEN n.state = 'queued' THEN now() ELSE j.run_at END,
  generation = CASE WHEN n.state = 'queued' THEN j.generation + 1 ELSE j.generation END,
  last_error = CASE WHEN n.spent THEN 'lease lost ' || n.losses || ' times'
    ELSE 'lease expired' END,
  updated_at = now()
FROM next n WHERE j.id = n.id
RETURNING j.id, j.kind, j.state, j.generation, j.payload, j.tenant_id, j.lease_losses,
  n.owner AS lost_owner, j.notify"""

# A paused job whose wait ended resumes to `queued` later; a waiting one is due now. TS
# `services/sweep.mts` runs the same statement.
_WAITS = """WITH paused AS (
  UPDATE {t} SET paused_from = 'queued', lease_owner = NULL, lease_until = NULL,
    updated_at = now()
  WHERE state = 'paused' AND paused_from = 'waiting' AND lease_until < now() RETURNING id)
UPDATE {t} SET state = 'queued', run_at = now(), lease_owner = NULL, lease_until = NULL,
  generation = generation + 1, updated_at = now()
WHERE state = 'waiting' AND lease_until < now() RETURNING id, kind, generation, payload"""


class PostgresQueueDriver(BaseDriver):
    """Jobs in Postgres rows, claimed with ``FOR UPDATE SKIP LOCKED`` (psycopg 3, async).

    A ``waiting`` row keeps its resume event in ``lease_owner`` and the end of its wait in
    ``lease_until``, so the job table needs no new column. A TS worker never claims it.
    """

    shares_connection = False
    """True when every ``connect`` gives the one connection of the caller, as with
    ``bind_queue``: two threads must not use the driver at the same time."""

    def __init__(
        self,
        config: PostgresConfig | Mapping[str, Any],
        connect: Connect | None = None,
        *,
        name: str = "postgres",
        result_max_bytes: int = MAX_RESULT_BYTES,
        effect_page_max: int = MAX_PAGE_LIMIT,
    ) -> None:
        """``result_max_bytes`` is the settings ``queue.resultMaxBytes``, and
        ``effect_page_max`` the settings ``queue.effects.pageMax``."""
        super().__init__(
            name, QUEUE_SPEC_VERSION, [DELAY, PRIORITY, DEAD_LETTER, DEDUPE, WAIT, NOTIFY]
        )
        self.config = (
            config if isinstance(config, PostgresConfig) else PostgresConfig.model_validate(config)
        )
        self._connect = connect
        self._result_max_bytes = result_max_bytes
        self._effect_page_max = effect_page_max
        self._table = sql.Identifier(self.config.table)
        self._inbound = sql.Identifier(self.config.inbound_table)
        self._effects = sql.Identifier(self.config.effects_table)
        self._pauses = sql.Identifier(self.config.pauses_table)

    @property
    def connect(self) -> Connect | None:
        """The connection factory that the driver was built with."""
        return self._connect

    @property
    def effects(self) -> PostgresEffectStore:
        """The effect ledger in table ``effects_table``, on the connections of the driver."""
        return PostgresEffectStore(self.config, self._connect, page_max=self._effect_page_max)

    def _conn(self) -> AbstractAsyncContextManager[psycopg.AsyncConnection[DictRow]]:
        """One connection per call. Pass ``connect`` (for example a pool) to reuse connections."""
        return queue_connection(self.config.url, self._connect)

    def _q(self, text: str) -> sql.Composed:
        return sql.SQL(text).format(
            t=self._table, i=self._inbound, e=self._effects, p=self._pauses
        )

    def job_table(self) -> JobTable:
        """The database URL and the table names of the job rows of this driver."""
        c = self.config
        return JobTable(c.url, c.table, c.inbound_table, c.effects_table, c.pauses_table)

    def lanes(self) -> Lanes | None:
        """The lane map of a driver that routes its wakes by lane. ``postgres`` has none."""
        return None

    async def enqueue(
        self,
        kind: str,
        payload: dict[str, Any],
        *,
        tenant_id: str | None,
        run_at: datetime | None = None,
        priority: int = 0,
        dedupe_key: str | None = None,
        max_attempts: int = 5,
        id: str | None = None,
        affinity: str | None = None,
        notify: str | None = None,
    ) -> str:
        job = await self._enqueue(
            kind,
            payload,
            tenant_id=tenant_id,
            run_at=run_at,
            priority=priority,
            dedupe_key=dedupe_key,
            max_attempts=max_attempts,
            id=id,
            affinity=affinity,
            notify=notify,
        )
        if job.inserted and job.due:
            await self._woken([Wake(kind, job.id, job.generation, payload)])
        return job.id

    async def _enqueue(self, kind: str, payload: dict[str, Any], **options: Any) -> Enqueued:
        statements = build_enqueue(kind, payload, table=self.config.table, **options)
        async with self._conn() as conn, conn.transaction():
            return enqueued(await run_psycopg(conn, statements))

    async def _woken(self, wakes: list[Wake]) -> None:
        """Called after a commit that made jobs claimable. The ``rabbitmq`` and ``bullmq``
        drivers send a wake message for each."""

    async def claim(
        self,
        kinds: list[str],
        owner: str,
        lease_ms: int,
        limit: int,
        *,
        affinity: ClaimAffinity | None = None,
        only_affinity: bool = False,
        routes: LaneRoutes | None = None,
    ) -> list[ClaimedJob]:
        if limit < 1:
            return []
        query = self._q(
            "WITH picked AS MATERIALIZED (SELECT id FROM {t} WHERE state IN ('queued', 'failed')"
            " AND run_at <= now() AND (cardinality(%(kinds)s::text[]) = 0 OR kind = ANY(%(kinds)s))"
            f" AND {_NOT_PAUSED} AND {_CLAIMABLE}"
            " ORDER BY priority DESC, run_at LIMIT %(limit)s FOR UPDATE SKIP LOCKED)"
            " UPDATE {t} SET state = 'running', lease_owner = %(owner)s,"
            " lease_until = now() + %(lease)s * interval '1 millisecond',"
            " attempts = attempts + 1, updated_at = now()"
            f" WHERE id IN (SELECT id FROM picked) RETURNING {_COLUMNS}"
        )
        params = {
            "owner": owner,
            "lease": max(1, lease_ms),
            "kinds": kinds,
            "limit": limit,
            **_filter(affinity, only_affinity, routes),
        }
        async with self._conn() as conn:
            rows = await (await conn.execute(query, params)).fetchall()
        jobs = [_claimed(r) for r in rows]
        return sorted(jobs, key=lambda j: (-j.priority, j.run_at))

    async def claim_one(
        self,
        job_id: str,
        generation: int,
        kinds: list[str],
        owner: str,
        lease_ms: int,
        *,
        affinity: ClaimAffinity | None = None,
        only_affinity: bool = False,
        routes: LaneRoutes | None = None,
    ) -> ClaimedJob | None:
        """Claim the job of one wake message. None when the job is not due, not of
        ``kinds``, of a paused kind, of another affinity or lane, or holds a newer generation:
        the message is stale. An empty ``kinds`` claims nothing: a taker with no kind can run
        no job."""
        if not kinds:
            return None
        query = self._q(
            "UPDATE {t} SET state = 'running', lease_owner = %(owner)s,"
            " lease_until = now() + %(lease)s * interval '1 millisecond',"
            " attempts = attempts + 1, updated_at = now()"
            " WHERE id = (SELECT id FROM {t} WHERE id = %(id)s AND generation <= %(generation)s"
            " AND state IN ('queued', 'failed') AND run_at <= now()"
            " AND (cardinality(%(kinds)s::text[]) = 0 OR kind = ANY(%(kinds)s))"
            f" AND {_NOT_PAUSED} AND {_CLAIMABLE} FOR UPDATE SKIP LOCKED)"
            f" RETURNING {_COLUMNS}"
        )
        params = {
            "id": job_id,
            "generation": generation,
            "kinds": kinds,
            "owner": owner,
            "lease": max(1, lease_ms),
            **_filter(affinity, only_affinity, routes),
        }
        async with self._conn() as conn:
            row = await (await conn.execute(query, params)).fetchone()
        return None if row is None else _claimed(row)

    async def _waiting_wake(self, message: WakeMessage) -> Wake | None:
        """The wake to send again for a message of a kind that the taker does not run. None when
        the job no longer waits for a worker, so a wake that nobody needs leaves its lane. The
        payload gives the lane."""
        query = self._q(
            "SELECT id, kind, generation, payload FROM {t} WHERE id = %(id)s"
            " AND generation <= %(generation)s AND state IN ('queued', 'failed')"
            f" AND run_at <= now() AND {_NOT_PAUSED}"
        )
        params = {"id": message.id, "generation": message.generation}
        async with self._conn() as conn:
            row = await (await conn.execute(query, params)).fetchone()
        return None if row is None else _wake(row)

    async def _running(
        self,
        job_id: str,
        owner: str | None,
        action: str,
        sets: str,
        params: dict[str, Any],
        where: str = "",
    ) -> dict[str, Any]:
        async with self._conn() as conn:
            return await self._running_on(conn, job_id, owner, action, sets, params, where)

    async def _running_on(
        self,
        conn: psycopg.AsyncConnection[DictRow],
        job_id: str,
        owner: str | None,
        action: str,
        sets: str,
        params: dict[str, Any],
        where: str = "",
    ) -> dict[str, Any]:
        """The guarded change of a running job. ``where`` adds conditions to the guard."""
        query = self._q(
            f"UPDATE {{t}} SET {sets}, updated_at = now()"
            " WHERE id = %(id)s AND state = 'running'"
            f" AND (%(owner)s::text IS NULL OR lease_owner = %(owner)s){where}"
            " RETURNING id, kind, state, generation, cancel_requested_at, payload, notify"
        )
        row = await (await conn.execute(query, {**params, "id": job_id, "owner": owner})).fetchone()
        if row is None:
            raise state_error(job_id, action)
        return dict(row)

    async def _end(
        self,
        job_id: str,
        owner: str | None,
        action: str,
        sets: str,
        params: dict[str, Any],
        where: str = "",
    ) -> None:
        """The guarded change of a running job that can end it. A job that ends resumes its
        ``notify`` event in the same transaction, and the wakes go out after the commit."""
        async with self._conn() as conn, conn.transaction():
            row = await self._running_on(conn, job_id, owner, action, sets, params, where)
            wakes = await self._resume_ended(conn, [row])
        await self._woken(wakes)

    async def _resume_ended(
        self, conn: psycopg.AsyncConnection[DictRow], rows: list[dict[str, Any]]
    ) -> list[Wake]:
        """Resume the ``notify`` event of each row in an end state, on ``conn`` in its
        transaction. The event lock comes after the row lock of the job. Return the wakes."""
        events = {r["notify"] for r in rows if r.get("notify") and r["state"] in TERMINAL_STATES}
        wakes: list[Wake] = []
        for event in sorted(events):
            lock, statement = build_resume(
                event, table=self.config.table, inbound_table=self.config.inbound_table
            )
            await run_psycopg(conn, [lock])
            wakes += [_wake(r) for r in await rows_psycopg(conn, statement)]
        return wakes

    async def _lock_event(self, conn: psycopg.AsyncConnection[DictRow], event: str) -> None:
        """Serialize ``suspend`` and ``resume`` of one event until the end of the transaction."""
        await conn.execute(
            "SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))",
            (event_lock(self.config.table, event),),
        )

    async def complete(
        self, job_id: str, owner: str | None = None, result: Any = None
    ) -> None:
        await self._end(
            job_id,
            owner,
            "complete",
            "state = 'succeeded', lease_owner = NULL, lease_until = NULL,"
            " result = %(result)s::jsonb",
            {"result": result_json(job_id, result, max_bytes=self._result_max_bytes)},
        )

    async def fail(
        self,
        job_id: str,
        error: str,
        retry_at: datetime | None = None,
        owner: str | None = None,
    ) -> None:
        retry = "(%(retry_at)s::timestamptz IS NOT NULL AND attempts < max_attempts)"
        await self._end(
            job_id,
            owner,
            "fail",
            f"state = CASE WHEN {retry} THEN 'failed' ELSE 'dead' END,"
            f" run_at = CASE WHEN {retry} THEN %(retry_at)s::timestamptz ELSE run_at END,"
            f" generation = CASE WHEN {retry} THEN generation + 1 ELSE generation END,"
            " last_error = %(error)s, lease_owner = NULL, lease_until = NULL",
            {"retry_at": retry_at, "error": error},
            " AND lease_until > now()",
        )

    async def stop_cancelled(self, job_id: str, owner: str | None = None) -> None:
        await self._end(
            job_id,
            owner,
            "stop",
            "state = 'cancelled', lease_owner = NULL, lease_until = NULL",
            {},
            " AND cancel_requested_at IS NOT NULL",
        )

    async def save_state(self, job_id: str, data: Any, owner: str | None = None) -> None:
        """Save ``data`` in ``state_data`` of a running job under a lease that has not ended.
        The next run of the job reads it as ``ClaimedJob.state_data``."""
        await self._running(
            job_id,
            owner,
            "save_state",
            "state_data = %(data)s::jsonb",
            {
                "data": result_json(
                    job_id, data, what="state_data", max_bytes=self._result_max_bytes
                )
            },
            " AND lease_until > now()",
        )

    async def heartbeat(self, job_id: str, lease_ms: int, owner: str | None = None) -> bool:
        row = await self._running(
            job_id,
            owner,
            "heartbeat",
            "lease_until = now() + %(lease)s * interval '1 millisecond'",
            {"lease": max(1, lease_ms)},
        )
        return row["cancel_requested_at"] is not None

    async def release(self, job_id: str, owner: str | None = None) -> None:
        row = await self._running(
            job_id,
            owner,
            "release",
            "state = 'queued', attempts = attempts - 1, lease_owner = NULL, lease_until = NULL,"
            " generation = generation + 1",
            {},
        )
        await self._woken([_wake(row)])

    async def suspend(
        self,
        job_id: str,
        event: str,
        until: datetime | None = None,
        owner: str | None = None,
    ) -> None:
        check_event(event)
        taken = self._q(
            "DELETE FROM {i} WHERE source = %s AND external_id = %s RETURNING external_id"
        )
        async with self._conn() as conn, conn.transaction():
            await self._lock_event(conn, event)
            early = await (await conn.execute(taken, (RESUME_SOURCE, event))).fetchone()
            sets = (
                "state = 'queued', run_at = now(), lease_owner = NULL, lease_until = NULL,"
                " generation = generation + 1"
                if early
                else "state = 'waiting', lease_owner = %(event)s,"
                " lease_until = %(until)s::timestamptz"
            )
            row = await self._running_on(
                conn,
                job_id,
                owner,
                "suspend",
                f"{sets}, attempts = attempts - 1",
                {"event": event, "until": until},
            )
        if early:
            await self._woken([_wake(row)])

    async def resume(self, event: str, *, priority: int | None = None) -> int:
        """Make the jobs that wait for ``event`` due now, with ``priority`` when given. With
        none, record the event in the inbound table for the next ``suspend``. Retention prunes
        old records."""
        lock, statement = build_resume(
            event,
            table=self.config.table,
            inbound_table=self.config.inbound_table,
            priority=priority,
        )
        async with self._conn() as conn, conn.transaction():
            await run_psycopg(conn, [lock])
            rows = await rows_psycopg(conn, statement)
        wakes = [_wake(r) for r in rows]
        await self._woken(wakes)
        return len(wakes)

    async def sweep(
        self,
        policies: Mapping[str, LeaseLossPolicy] | None = None,
        on_lease_lost: LeaseLostHook | None = None,
    ) -> int:
        async with self._conn() as conn:
            waits = await (await conn.execute(self._q(_WAITS))).fetchall()
            async with conn.transaction():
                swept = await (
                    await conn.execute(self._q(_SWEEP), {"policies": _policies(policies)})
                ).fetchall()
                resumed = await self._resume_ended(conn, [dict(r) for r in swept])
        queued = [r for r in swept if r["state"] == "queued"]
        await self._woken([*[_wake(r) for r in [*waits, *queued]], *resumed])
        await call_hook(on_lease_lost, [_lost(r) for r in swept])
        return len(waits) + len(swept)

    async def _control(self, statement: str, job_id: str) -> dict[str, Any] | None:
        async with self._conn() as conn:
            row = await (await conn.execute(self._q(statement), {"id": job_id})).fetchone()
        return None if row is None else dict(row)

    async def cancel(self, job_id: str) -> CancelOutcome:
        """Operator action: a queued, failed, waiting or paused job goes to ``cancelled``. A
        running job gets ``cancel_requested_at``, and its worker stops it at the next heartbeat.
        Raise ``queue.job.state`` for a job in a terminal state."""
        async with self._conn() as conn, conn.transaction():
            found = await (await conn.execute(self._q(controls.CANCEL), {"id": job_id})).fetchone()
            if found is None:
                raise controls.state_error(job_id, "cancel", "it is in a terminal state")
            row = dict(found)
            wakes = await self._resume_ended(conn, [row])
        await self._woken(wakes)
        return "requested" if row["state"] == "running" else "cancelled"

    async def pause(self, job_id: str) -> None:
        """Operator action: a queued, failed or waiting job goes to ``paused``."""
        if await self._control(controls.PAUSE, job_id) is None:
            raise controls.state_error(job_id, "pause", "it is not queued, failed or waiting")

    async def unpause(self, job_id: str) -> None:
        """Operator action: a paused job goes back to the state in ``paused_from``."""
        row = await self._control(controls.UNPAUSE, job_id)
        if row is None:
            raise controls.state_error(job_id, "resume", "it is not paused")
        if row["state"] == "queued":
            await self._woken([_wake(row)])

    async def replay(self, job_id: str) -> None:
        """Operator action: a dead job goes to ``queued`` with ``attempts`` and
        ``lease_losses`` at 0."""
        row = await self._control(controls.REPLAY, job_id)
        if row is None:
            raise controls.state_error(job_id, "replay", "it is not dead")
        await self._woken([_wake(row)])

    async def pause_kind(self, pattern: str, actor_id: str, reason: str) -> None:
        """Operator action: the claim skips every kind that ``pattern`` matches, for example
        ``tenant.*``. A second pause of one pattern replaces the actor and the reason."""
        params = {"pattern": check_pattern(pattern), "actor": actor_id, "reason": reason}
        async with self._conn() as conn:
            await conn.execute(self._q(controls.PAUSE_KIND), params)

    async def unpause_kind(self, pattern: str) -> bool:
        """Operator action: remove the pause of ``pattern``. False when it was not paused."""
        async with self._conn() as conn:
            cur = await conn.execute(self._q(controls.UNPAUSE_KIND), {"pattern": pattern})
            return await cur.fetchone() is not None

    async def kind_pauses(self) -> list[KindPause]:
        """The kind pauses, oldest first."""
        async with self._conn() as conn:
            rows = await (await conn.execute(self._q(controls.KIND_PAUSES))).fetchall()
        return [KindPause(r["pattern"], r["actor_id"], r["reason"], r["created_at"]) for r in rows]

    async def stats(self) -> list[KindStats]:
        """The queue gauges per kind, with the grouped ``SELECT`` of the TS driver."""
        query = self._q(
            "SELECT kind,"
            " count(*) FILTER (WHERE state IN ('queued', 'failed') AND run_at <= now()) AS depth,"
            " coalesce(extract(epoch FROM now() - min(run_at) FILTER"
            " (WHERE state IN ('queued', 'failed') AND run_at <= now())), 0) AS oldest,"
            " count(*) FILTER (WHERE state = 'dead') AS dead"
            " FROM {t} WHERE state IN ('queued', 'failed', 'dead') GROUP BY kind ORDER BY kind"
        )
        async with self._conn() as conn:
            rows = await (await conn.execute(query)).fetchall()
        return [
            KindStats(r["kind"], int(r["depth"]), max(0.0, float(r["oldest"])), int(r["dead"]))
            for r in rows
        ]

    async def dead_letters(self, limit: int) -> list[DeadJob]:
        query = self._q(
            "SELECT id, kind, payload, tenant_id, attempts, last_error FROM {t}"
            " WHERE state = 'dead' ORDER BY updated_at LIMIT %s"
        )
        async with self._conn() as conn:
            rows = await (await conn.execute(query, (limit,))).fetchall()
        return [
            DeadJob(
                id=str(r["id"]),
                kind=r["kind"],
                payload=dict(r["payload"]),
                tenant_id=None if r["tenant_id"] is None else str(r["tenant_id"]),
                attempts=r["attempts"],
                last_error=r["last_error"],
            )
            for r in rows
        ]

    async def prune(self, before: datetime, chunk: int = CLEANUP_CHUNK) -> int:
        """Delete the ``succeeded``, ``dead`` and ``cancelled`` jobs last changed before
        ``before``. Return the count."""
        query = self._q(
            "DELETE FROM {t} WHERE id IN (SELECT id FROM {t}"
            " WHERE state IN ('succeeded', 'dead', 'cancelled') AND updated_at < %(before)s"
            " LIMIT %(limit)s) RETURNING id"
        )
        async with self._conn() as conn:
            return await delete_in_chunks(conn, query, before, chunk)

    async def prune_inbound(self, before: datetime, chunk: int = CLEANUP_CHUNK) -> int:
        """Delete the inbound ids received before ``before``, resume records included. Return
        the count."""
        query = self._q(
            "DELETE FROM {i} WHERE (source, external_id) IN (SELECT source, external_id FROM {i}"
            " WHERE received_at < %(before)s LIMIT %(limit)s) RETURNING source"
        )
        async with self._conn() as conn:
            return await delete_in_chunks(conn, query, before, chunk)

    async def state(self, job_id: str) -> dict[str, Any] | None:
        """The row of a job, for tools and tests."""
        async with self._conn() as conn:
            row = await (
                await conn.execute(self._q("SELECT * FROM {t} WHERE id = %s"), (job_id,))
            ).fetchone()
        return None if row is None else dict(row)

