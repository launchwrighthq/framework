"""The event outbox: an event row commits with the state change, and the relay delivers it after
the commit. TS twin: ``services/outbox.mts``; both sides use the table ``queue_outbox``.

``write_outbox`` joins the transaction of the caller: a psycopg ``AsyncConnection``, or a
SQLAlchemy ``AsyncConnection`` or ``AsyncSession``. ``write_outbox_sync`` takes a sync SQLAlchemy
``Connection`` or ``Session``. A listener gets each event at least once, so it drops a second
delivery by ``id``. A listener of two arguments also gets an ``OutboxContext``, whose ``effect``
runs each external call at most once.
"""

from __future__ import annotations

import asyncio
import inspect
import json
import logging
import re
from collections.abc import AsyncIterator, Awaitable, Callable, Mapping
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any, Literal, cast

import psycopg
from launchwright.db import as_tenant, current_tenant
from launchwright.kernel import (
    Clock,
    LaunchwrightError,
    SystemClock,
    libpq_url,
    trace_from_carrier,
    use_trace,
)
from psycopg import sql
from psycopg.rows import DictRow, dict_row
from sqlalchemy.sql.expression import Executable

from ..drivers.queue.contract import error_text, uuid7
from ..drivers.queue.postgres import PostgresConfig
from .cleanup import CLEANUP_CHUNK, delete_in_chunks
from .effects import EffectQuota
from .enqueue import trace_json
from .job import DEFAULT_BACKOFF, Backoff, backoff_ms, is_permanent
from .outbox_effects import OutboxContext, OutboxEffectStore, outbox_ledger
from .runner import run_async, run_psycopg, run_sync, text

_NAME = re.compile(r"^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$")
_TABLE = re.compile(r"^[a-z_][a-z0-9_]{0,62}$")
#: Only the queue module writes events whose name starts with this prefix.
RESERVED_PREFIX = "queue."
#: The events of the queue module that the event bus carries, so ``Outbox.publish`` writes them.
BUS_EVENTS = frozenset({"queue.effect.escalated"})
#: The default lease of a claimed outbox batch.
DEFAULT_LEASE_MS = 60_000

ActorType = Literal["user", "admin", "api_key", "service", "system"]


@dataclass(frozen=True)
class OutboxEvent:
    """``name`` is ``<module>.<event>`` in snake case. A None ``tenant_id`` takes the ambient
    tenant of the write, and without one the event is a system event."""

    name: str
    payload: Mapping[str, Any] = field(default_factory=dict)
    tenant_id: str | None = None
    version: int = 1
    actor: Mapping[str, Any] = field(default_factory=lambda: {"type": "system", "id": None})
    #: Rows with one ordering key reach the listeners one at a time, in ``occurred_at`` order.
    #: A dead row does not hold the later ones. None: no order.
    ordering_key: str | None = None


@dataclass(frozen=True)
class EventEnvelope:
    """One event as ``contracts/events/envelope.schema.json`` gives it."""

    id: str
    name: str
    version: int
    occurred_at: datetime
    tenant_id: str | None
    actor: dict[str, Any]
    payload: dict[str, Any]
    trace: dict[str, str] | None = None
    """The trace of the writer (``traceparent`` and ``request_id``). None for an event
    written outside a trace."""


type OutboxHandler = (
    Callable[[EventEnvelope], Awaitable[None]]
    | Callable[[EventEnvelope, OutboxContext], Awaitable[None]]
    | Callable[[EventEnvelope], None]
    | Callable[[EventEnvelope, OutboxContext], None]
)
"""A listener. A sync one runs in a worker thread, so it never blocks the relay loop."""

type Connect = Callable[[], Awaitable[psycopg.AsyncConnection[DictRow]]]


def _row(event: OutboxEvent, *, bus: bool = False) -> dict[str, Any]:
    """The columns of one event row. With ``bus``, a name of ``BUS_EVENTS`` passes the checks."""
    queue_event = bus and event.name in BUS_EVENTS
    if not queue_event and event.name.startswith(RESERVED_PREFIX):
        raise LaunchwrightError(
            "queue.event.reserved",
            f'Event name "{event.name}" is reserved. Only the queue module writes events whose '
            f'name starts with "{RESERVED_PREFIX}".',
            context={"name": event.name},
        )
    if not queue_event and not _NAME.match(event.name):
        raise LaunchwrightError(
            "queue.outbox.name",
            f'Event name "{event.name}" is invalid. Use <module>.<event> in snake case, for '
            "example auth.user_created.",
            context={"name": event.name},
        )
    if not isinstance(event.payload, Mapping):
        raise LaunchwrightError(
            "queue.outbox.payload",
            f'The payload of event "{event.name}" must be a JSON object.',
            context={"name": event.name},
        )
    return {
        "id": uuid7(),
        "name": event.name,
        "version": event.version,
        "tenant_id": current_tenant() if event.tenant_id is None else event.tenant_id,
        "actor": json.dumps(dict(event.actor)),
        "payload": json.dumps(dict(event.payload)),
        "ordering_key": event.ordering_key,
        "trace": trace_json(),
    }


def _check_table(table: str) -> str:
    if not _TABLE.match(table):
        raise LaunchwrightError(
            "queue.outbox.table", f'The outbox table name "{table}" is invalid.'
        )
    return table


def build_write_outbox(event: OutboxEvent, *, table: str = "queue_outbox") -> list[Executable]:
    """The statement that writes one event row. It returns the event ``id``. No I/O.

    Raise ``queue.outbox.name`` for a bad name and ``queue.event.reserved`` for a name that
    starts with ``queue.``.
    """
    return _insert(event, table)


def _insert(event: OutboxEvent, table: str, *, bus: bool = False) -> list[Executable]:
    _check_table(table)
    return [
        text(
            f'INSERT INTO "{table}" (id, name, version, tenant_id, actor, payload, ordering_key,'
            " trace) VALUES (CAST(:id AS uuid), :name, :version, CAST(:tenant_id AS uuid),"
            " CAST(:actor AS jsonb), CAST(:payload AS jsonb), :ordering_key,"
            " CAST(:trace AS jsonb)) RETURNING id",
            **_row(event, bus=bus),
        )
    ]


async def write_outbox(conn: Any, event: OutboxEvent, *, table: str = "queue_outbox") -> str:
    """Write one event row in the open transaction of ``conn``: a psycopg ``AsyncConnection``,
    or a SQLAlchemy ``AsyncConnection`` or ``AsyncSession``. Return the event id."""
    return _event_id(await _run_in(conn, build_write_outbox(event, table=table)))


async def _run_in(conn: Any, statements: list[Executable]) -> dict[str, Any] | None:
    """Run ``statements`` in the open transaction of a psycopg or SQLAlchemy ``conn``."""
    if isinstance(conn, psycopg.AsyncConnection):
        return await run_psycopg(conn, statements)
    return await run_async(conn, statements)


def write_outbox_sync(conn: Any, event: OutboxEvent, *, table: str = "queue_outbox") -> str:
    """``write_outbox`` for a sync SQLAlchemy ``Connection`` or ``Session``."""
    return _event_id(run_sync(conn, build_write_outbox(event, table=table)))


def _event_id(row: dict[str, Any] | None) -> str:
    if row is None:
        raise LaunchwrightError("queue.outbox.row", "the outbox insert returned no row")
    return str(row["id"])


def _takes_context(handler: OutboxHandler) -> bool:
    """True for a handler with a second positional parameter, the ``OutboxContext``."""
    kinds = (inspect.Parameter.POSITIONAL_ONLY, inspect.Parameter.POSITIONAL_OR_KEYWORD)
    params = inspect.signature(handler).parameters.values()
    return len([p for p in params if p.kind in kinds]) >= 2


async def _invoke(handler: OutboxHandler, *args: Any) -> None:
    """Await an async handler. Run a sync one with ``asyncio.to_thread``."""
    if inspect.iscoroutinefunction(handler):
        await cast("Awaitable[None]", handler(*args))
        return
    outcome = await asyncio.to_thread(handler, *args)
    if inspect.isawaitable(outcome):
        await outcome


@dataclass(frozen=True)
class _Listener:
    name: str
    handler: OutboxHandler
    with_context: bool


class Outbox:
    """The listeners and the relay of one outbox table.

    ``relay`` claims a batch with ``FOR UPDATE SKIP LOCKED`` and a lease, runs the listeners of
    each row outside any relay transaction, then marks each row delivered or records the failure:
    a retry with backoff, or ``dead_at`` after ``max_attempts`` or when every failed listener
    raised a permanent error. A row with an ordering key is due only when no earlier row of the
    key waits. Each listener that runs gets its row in ``deliveries`` (default
    ``<table>_deliveries``, the TS table ``queue_outbox_deliveries``), and a retry skips each
    listener whose row has ``delivered_at``.
    """

    def __init__(
        self,
        url: str,
        *,
        table: str = "queue_outbox",
        deliveries: str | None = None,
        connect: Connect | None = None,
        batch: int = 100,
        max_attempts: int = 10,
        lease_ms: int = DEFAULT_LEASE_MS,
        backoff: Backoff = DEFAULT_BACKOFF,
        clock: Clock | None = None,
        logger: logging.Logger | None = None,
        effects_table: str = "queue_effects",
        quota: EffectQuota | None = None,
    ) -> None:
        self.table = _check_table(table)
        self._effects = PostgresConfig(url=url, effects_table=effects_table)
        self._quota = quota
        self.deliveries = _check_table(deliveries or f"{table}_deliveries")
        self._url = url
        self._connect = connect
        self._batch = batch
        self._max_attempts = max_attempts
        self._lease_ms = lease_ms
        self._backoff = backoff
        self._clock: Clock = clock or SystemClock()
        self._log = logger or logging.getLogger("launchwright.queue")
        self._handlers: dict[str, list[_Listener]] = {}
        self._added: dict[str, int] = {}

    @property
    def url(self) -> str:
        """The Postgres URL of the outbox table."""
        return self._url

    def on(
        self, name: str, handler: OutboxHandler, *, listener: str | None = None
    ) -> Callable[[], None]:
        """Add a listener of event ``name``. Return a function that removes it.

        ``listener`` is its name in the deliveries table, unique per event. Default
        ``<event>#<n>``, where n counts the listeners of the event from 1 in the order of ``on``
        calls, as in TS. Raise ``queue.outbox.listener`` for a second listener with one name.
        """
        n = self._added.get(name, 0) + 1
        self._added[name] = n
        entry = _Listener(listener or f"{name}#{n}", handler, _takes_context(handler))
        current = self._handlers.setdefault(name, [])
        if any(other.name == entry.name for other in current):
            raise LaunchwrightError(
                "queue.outbox.listener",
                f'Event "{name}" has a listener named "{entry.name}". Give each listener of an'
                " event its own name.",
                context={"event": name, "listener": entry.name},
            )
        current.append(entry)

        def off() -> None:
            self._handlers[name] = [h for h in self._handlers.get(name, []) if h is not entry]

        return off

    @asynccontextmanager
    async def _conn(self) -> AsyncIterator[psycopg.AsyncConnection[DictRow]]:
        if self._connect is not None:
            conn = await self._connect()
        else:
            try:
                conn = await psycopg.AsyncConnection.connect(
                    libpq_url(self._url), autocommit=True, row_factory=dict_row
                )
            except psycopg.OperationalError as error:
                raise LaunchwrightError(
                    "queue.outbox.connect",
                    "cannot connect to the outbox database",
                    context={"table": self.table},
                ) from error
        async with conn:
            yield conn

    def _q(self, text: str) -> sql.Composed:
        return sql.SQL(text).format(t=sql.Identifier(self.table), d=sql.Identifier(self.deliveries))

    async def publish(self, name: str, payload: Any, *, conn: Any = None) -> None:
        """The kernel event bus transport: ``events.set_transport(outbox.publish)``. Without
        ``conn``, the row commits on its own. With ``conn`` (a psycopg
        ``AsyncConnection``, or a SQLAlchemy ``AsyncConnection`` or ``AsyncSession``), the row
        joins the open transaction of the caller. Raise ``queue.event.reserved`` for a name that
        starts with ``queue.``, except ``queue.effect.escalated``, which the reconciler emits."""
        statements = _insert(OutboxEvent(name, payload), self.table, bus=True)
        if conn is not None:
            _event_id(await _run_in(conn, statements))
            return
        async with self._conn() as own:
            _event_id(await run_psycopg(own, statements))

    async def relay(self) -> int:
        """Deliver one batch of due rows. Return the number of rows taken."""
        # A row of an ordering key waits while an earlier row of the key is neither delivered
        # nor dead.
        claim = self._q(
            "WITH picked AS MATERIALIZED (SELECT id FROM {t}"
            " WHERE delivered_at IS NULL AND dead_at IS NULL"
            " AND available_at <= now() AND (lease_until IS NULL OR lease_until <= now())"
            " AND (ordering_key IS NULL OR NOT EXISTS (SELECT 1 FROM {t} AS earlier"
            " WHERE earlier.ordering_key = {t}.ordering_key AND earlier.delivered_at IS NULL"
            " AND earlier.dead_at IS NULL"
            " AND (earlier.occurred_at, earlier.id) < ({t}.occurred_at, {t}.id)))"
            " ORDER BY occurred_at, id LIMIT %(batch)s FOR UPDATE SKIP LOCKED)"
            " UPDATE {t} SET lease_until = date_trunc('milliseconds',"
            " now() + %(lease)s * interval '1 millisecond')"
            " WHERE id IN (SELECT id FROM picked)"
            " RETURNING id, name, version, occurred_at, tenant_id, actor, payload, attempts,"
            " lease_until, trace"
        )
        deadline = self._clock.timestamp() + self._lease_ms / 1000
        async with self._conn() as conn:
            cur = await conn.execute(claim, {"lease": self._lease_ms, "batch": self._batch})
            rows = sorted(await cur.fetchall(), key=lambda r: (r["occurred_at"], str(r["id"])))
            for row in rows:
                # A row whose lease ended can belong to another relay now. It stays due.
                if self._clock.timestamp() >= deadline:
                    break
                error, permanent = await self._deliver(conn, row)
                await self._settle(conn, row, error, permanent)
        return len(rows)

    async def _deliver(
        self, conn: psycopg.AsyncConnection[DictRow], row: Mapping[str, Any]
    ) -> tuple[str | None, bool]:
        """Run the listeners of one row inside the trace of its writer and the tenant of the row."""
        with use_trace(trace_from_carrier(row["trace"])):
            return await self._deliver_in(conn, row)

    async def _deliver_in(
        self, conn: psycopg.AsyncConnection[DictRow], row: Mapping[str, Any]
    ) -> tuple[str | None, bool]:
        envelope = EventEnvelope(
            id=str(row["id"]),
            name=row["name"],
            version=row["version"],
            occurred_at=row["occurred_at"],
            tenant_id=None if row["tenant_id"] is None else str(row["tenant_id"]),
            actor=dict(row["actor"]),
            payload=dict(row["payload"]),
            trace=row["trace"],
        )
        errors: list[str] = []
        permanent = True
        listeners = list(self._handlers.get(row["name"], []))
        done = await self._delivered(conn, row["id"]) if listeners else set()
        for listener in listeners:
            if listener.name in done:
                continue
            try:
                with as_tenant(envelope.tenant_id):
                    await self._call(listener, envelope, row["lease_until"])
            except Exception as error:  # noqa: BLE001 - each listener error is recorded on the row
                text = error_text(error)
                errors.append(text)
                permanent = permanent and is_permanent(error)
                await self._record(conn, row["id"], listener.name, text)
                continue
            await self._record(conn, row["id"], listener.name, None)
        return ("; ".join(errors), permanent) if errors else (None, False)

    async def _call(self, listener: _Listener, envelope: EventEnvelope, lease: datetime) -> None:
        if not listener.with_context:
            await _invoke(listener.handler, envelope)
            return
        store = OutboxEffectStore(
            self._effects, self._connect, outbox=self.table, event_id=envelope.id, lease_until=lease
        )
        ctx = OutboxContext(envelope.id, listener.name, outbox_ledger(store, self._quota))
        await _invoke(listener.handler, envelope, ctx)

    async def _delivered(self, conn: psycopg.AsyncConnection[DictRow], event_id: Any) -> set[str]:
        """The names of the listeners of the event that have a delivered row."""
        query = self._q(
            "SELECT listener FROM {d} WHERE event_id = %(id)s AND delivered_at IS NOT NULL"
        )
        rows = await (await conn.execute(query, {"id": event_id})).fetchall()
        return {str(r["listener"]) for r in rows}

    async def _record(
        self,
        conn: psycopg.AsyncConnection[DictRow],
        event_id: Any,
        listener: str,
        error: str | None,
    ) -> None:
        """Write the delivery row of one listener run: delivered when ``error`` is None, else one
        more failed attempt."""
        delivered = "now()" if error is None else "NULL"
        query = self._q(
            "INSERT INTO {d} (event_id, listener, attempts, last_error, delivered_at)"
            f" VALUES (%(id)s, %(listener)s, 1, %(error)s, {delivered})"
            " ON CONFLICT (event_id, listener) DO UPDATE SET attempts = {d}.attempts + 1,"
            " last_error = excluded.last_error, delivered_at = excluded.delivered_at,"
            " updated_at = now()"
        )
        await conn.execute(query, {"id": event_id, "listener": listener, "error": error})

    async def _settle(
        self,
        conn: psycopg.AsyncConnection[DictRow],
        row: Mapping[str, Any],
        error: str | None,
        permanent: bool,
    ) -> None:
        mine = " WHERE id = %(id)s AND lease_until = %(lease)s RETURNING id"
        params: dict[str, Any] = {"id": row["id"], "lease": row["lease_until"]}
        if error is None:
            query = self._q("UPDATE {t} SET delivered_at = now(), lease_until = NULL" + mine)
        else:
            attempts = row["attempts"] + 1
            dead = permanent or attempts >= self._max_attempts
            self._log.warning(
                "queue.outbox.delivery_failed event=%s id=%s attempts=%d dead=%s: %s",
                row["name"],
                row["id"],
                attempts,
                dead,
                error,
            )
            params.update(attempts=attempts, error=error)
            if dead:
                sets = "dead_at = now()"
            else:
                delay = timedelta(milliseconds=backoff_ms(attempts, self._backoff))
                params["available"] = self._clock.now() + delay
                sets = "available_at = %(available)s"
            query = self._q(
                "UPDATE {t} SET attempts = %(attempts)s, last_error = %(error)s,"
                f" lease_until = NULL, {sets}" + mine
            )
        updated = await (await conn.execute(query, params)).fetchone()
        if updated is None:
            self._log.warning("queue.outbox.lease_lost event=%s id=%s", row["name"], row["id"])

    async def prune(self, before: datetime, chunk: int = CLEANUP_CHUNK) -> int:
        """Delete delivered and dead rows older than ``before``, with their delivery rows
        (``ON DELETE CASCADE``). Return the count of events."""
        text = (
            "DELETE FROM {t} WHERE id IN (SELECT id FROM {t} WHERE %s < %%(before)s"
            " LIMIT %%(limit)s) RETURNING id"
        )
        async with self._conn() as conn:
            delivered = await delete_in_chunks(conn, self._q(text % "delivered_at"), before, chunk)
            dead = await delete_in_chunks(conn, self._q(text % "dead_at"), before, chunk)
            return delivered + dead
