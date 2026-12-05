"""The effect intent writer: a statement builder and two runners.

A producer writes the intent of an effect, state ``reserved``, in its own transaction with the job
that makes the effect. A pair that has a row keeps it.
"""

from __future__ import annotations

import json
from typing import Any

from launchwright.kernel import LaunchwrightError
from sqlalchemy.engine import Connection
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncSession
from sqlalchemy.orm import Session
from sqlalchemy.sql.expression import Executable

from ..drivers.queue.contract import uuid7
from .effects import POLICIES
from .runner import Row, run_async, run_sync, text


def build_reserve_effect(
    name: str,
    key: str,
    *,
    job_id: str | None = None,
    policy: str = "reconcile",
    payload: dict[str, Any] | None = None,
    table: str = "queue_effects",
) -> list[Executable]:
    """The statements that write one intent. The last one returns ``id`` and ``inserted``.
    ``job_id`` None leaves the effect with no job, as TS ``reserve`` does."""
    check_policy(policy)
    insert = text(
        keep_pair(
            table,
            "id, job_id, name, key, state, policy, payload",
            "CAST(:id AS uuid), CAST(:job_id AS uuid), :name, :key, 'reserved', :policy,"
            " CAST(:payload AS jsonb)",
        ),
        id=uuid7(),
        job_id=job_id,
        name=name,
        key=key,
        policy=policy,
        payload=json.dumps(payload or {}),
    )
    return [effect_lock(table, name, key), insert]


def check_policy(policy: str) -> str:
    """Raise ``queue.effect.policy`` for a policy that is not one of ``POLICIES``."""
    if policy not in POLICIES:
        raise LaunchwrightError(
            "queue.effect.policy",
            f"effect policy {policy!r} is invalid; use reconcile, idempotent or manual",
            context={"policy": policy},
        )
    return policy


def effect_lock(table: str, name: str, key: str) -> Executable:
    """The transaction advisory lock of one (``name``, ``key``) pair of ``table``."""
    return text(
        "SELECT pg_advisory_xact_lock(hashtextextended(:lock, 0))",
        lock=f"queue.effect:{table}:{name}:{key}",
    )


def keep_pair(table: str, columns: str, values: str) -> str:
    """An insert of one row that keeps the row a pair has. It returns ``id`` and ``inserted``.
    ``values`` binds ``:name`` and ``:key``."""
    return (
        f'WITH ins AS (INSERT INTO "{table}" ({columns}) VALUES ({values})'
        " ON CONFLICT (name, key) DO NOTHING RETURNING id)"
        " SELECT id, true AS inserted FROM ins"
        f' UNION ALL SELECT id, false FROM "{table}" WHERE name = :name AND key = :key'
        " AND NOT EXISTS (SELECT 1 FROM ins) LIMIT 1"
    )


def _effect_id(row: Row | None) -> str:
    if row is None:
        raise LaunchwrightError("queue.effect.row", "the reserve statement returned no row")
    return str(row["id"])


def reserve_effect_sync(
    session: Session | Connection,
    name: str,
    key: str,
    *,
    job_id: str | None = None,
    **options: Any,
) -> str:
    """Write the intent of effect (``name``, ``key``) of job ``job_id`` in the open transaction
    of ``session``. Return the effect id. ``options`` are ``policy``, ``payload`` and ``table``."""
    return _effect_id(run_sync(session, build_reserve_effect(name, key, job_id=job_id, **options)))


async def reserve_effect(
    session: AsyncSession | AsyncConnection,
    name: str,
    key: str,
    *,
    job_id: str | None = None,
    **options: Any,
) -> str:
    """``reserve_effect_sync`` for an ``AsyncSession`` or an ``AsyncConnection``."""
    statements = build_reserve_effect(name, key, job_id=job_id, **options)
    return _effect_id(await run_async(session, statements))
