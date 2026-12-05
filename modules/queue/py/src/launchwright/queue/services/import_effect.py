"""The effect import writer: one ``uncertain``, ``confirmed`` or ``failed`` effect in the caller's
transaction, for a data copy from another ledger. A pair that has a row keeps it.

``settled_at`` defaults to the import time: retention deletes a settled effect by that time, so an
old original time would delete the copied rows at its next run.
"""

from __future__ import annotations

import json
import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import Any

from launchwright.kernel import LaunchwrightError
from sqlalchemy.engine import Connection
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncSession
from sqlalchemy.orm import Session
from sqlalchemy.sql.expression import Executable

from ..drivers.queue.contract import uuid7
from .effects import MAX_EFFECT_RESULT_BYTES, result_text
from .reserve_effect import check_policy, effect_lock, keep_pair
from .runner import Row, run_async, run_sync, text

IMPORT_STATES = ("uncertain", "confirmed", "failed")
_UNIQUE = "23505"
_COLUMNS = (
    "id, job_id, name, key, state, policy, payload, result, last_error, calls, next_check_at,"
    " created_at, submitted_at, settled_at"
)
_VALUES = (
    "CAST(:id AS uuid), CAST(:job_id AS uuid), :name, :key, :state, :policy,"
    " CAST(:payload AS jsonb), CAST(:result AS jsonb), :error, :calls,"
    " CASE WHEN CAST(:check_now AS boolean) THEN now() END,"
    " COALESCE(CAST(:created_at AS timestamptz), now()),"
    " COALESCE(CAST(:submitted_at AS timestamptz), CAST(:created_at AS timestamptz), now()),"
    " CASE WHEN CAST(:settles AS boolean)"
    " THEN COALESCE(CAST(:settled_at AS timestamptz), now()) END"
)


@dataclass(frozen=True)
class ImportedEffect:
    """The id of the row of the pair. ``inserted`` is False when the pair had a row already."""

    id: str
    inserted: bool


def _refuse(message: str, **context: Any) -> LaunchwrightError:
    return LaunchwrightError("queue.effect.import", message, context=context)


def _check_state(state: str, policy: str) -> None:
    if state not in IMPORT_STATES:
        raise _refuse(
            f"an effect cannot be imported as {state!r}; use uncertain, confirmed or failed",
            state=state,
        )
    check_policy(policy)
    if state == "uncertain" and policy == "idempotent":
        raise _refuse(
            "an uncertain effect cannot be imported with policy 'idempotent': no job retries it",
            state=state,
            policy=policy,
        )


def _check_columns(
    state: str, error: str | None, result: Any, calls: int, settled_at: datetime | None
) -> None:
    if state == "failed" and not error:
        raise _refuse("a failed effect needs a non-empty error", state=state)
    if state != "confirmed" and result is not None:
        raise _refuse(f"an effect imported as {state!r} takes no result", state=state)
    if state == "uncertain" and settled_at is not None:
        raise _refuse("an uncertain effect has no settled_at", state=state)
    if isinstance(calls, bool) or not isinstance(calls, int) or calls < 0:
        raise _refuse(f"calls {calls!r} is invalid; use an integer of 0 or more", calls=calls)


def _effect_id(id: str | None) -> str:
    if id is None:
        return uuid7()
    try:
        return str(uuid.UUID(id))
    except (ValueError, TypeError, AttributeError) as error:
        raise _refuse(f"id {id!r} is not a UUID", id=id) from error


def _id_held(error: IntegrityError, options: dict[str, Any]) -> bool:
    """True for a unique violation. ON CONFLICT covers the pair only, so it is the primary key."""
    return options.get("id") is not None and getattr(error.orig, "sqlstate", None) == _UNIQUE


def _held_refusal(options: dict[str, Any]) -> LaunchwrightError:
    effect_id = options["id"]
    return _refuse(f"effect id {effect_id} belongs to another (name, key) pair", id=effect_id)


def build_import_effect(
    name: str,
    key: str,
    *,
    state: str,
    policy: str = "reconcile",
    payload: dict[str, Any] | None = None,
    result: Any = None,
    error: str | None = None,
    job_id: str | None = None,
    calls: int = 1,
    created_at: datetime | None = None,
    submitted_at: datetime | None = None,
    settled_at: datetime | None = None,
    table: str = "queue_effects",
    id: str | None = None,
    result_max_bytes: int = MAX_EFFECT_RESULT_BYTES,
) -> list[Executable]:
    """The statements that import one effect. The last one returns ``id`` and ``inserted``.
    ``submitted_at`` defaults to ``created_at``, then to the import time. ``id`` keeps the id of
    a source row; None gives a new one. ``result_max_bytes`` is the settings
    ``queue.effects.resultMaxBytes``."""
    _check_state(state, policy)
    _check_columns(state, error, result, calls, settled_at)
    insert = text(
        keep_pair(table, _COLUMNS, _VALUES),
        id=_effect_id(id),
        job_id=job_id,
        name=name,
        key=key,
        state=state,
        policy=policy,
        payload=json.dumps(payload or {}),
        result=result_text(name, result, result_max_bytes) if state == "confirmed" else None,
        error=error,
        calls=calls,
        check_now=state == "uncertain" and policy == "reconcile",
        created_at=created_at,
        submitted_at=submitted_at,
        settles=state != "uncertain",
        settled_at=settled_at,
    )
    return [effect_lock(table, name, key), insert]


def _imported(row: Row | None) -> ImportedEffect:
    if row is None:
        raise LaunchwrightError("queue.effect.row", "the import statement returned no row")
    return ImportedEffect(str(row["id"]), bool(row["inserted"]))


def import_effect_sync(
    session: Session | Connection, name: str, key: str, *, state: str, **options: Any
) -> ImportedEffect:
    """Import effect (``name``, ``key``) as ``state`` in the open transaction of ``session``.
    ``options`` are the keyword arguments of ``build_import_effect``. An ``id`` that another pair
    holds raises ``queue.effect.import``, and the caller rolls back."""
    statements = build_import_effect(name, key, state=state, **options)
    try:
        return _imported(run_sync(session, statements))
    except IntegrityError as error:
        if not _id_held(error, options):
            raise
        raise _held_refusal(options) from error


async def import_effect(
    session: AsyncSession | AsyncConnection, name: str, key: str, *, state: str, **options: Any
) -> ImportedEffect:
    """``import_effect_sync`` for an ``AsyncSession`` or an ``AsyncConnection``."""
    statements = build_import_effect(name, key, state=state, **options)
    try:
        return _imported(await run_async(session, statements))
    except IntegrityError as error:
        if not _id_held(error, options):
            raise
        raise _held_refusal(options) from error
