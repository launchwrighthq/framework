"""The storage of the effect ledger and its Postgres form.

Each change is one guarded statement that names the states it leaves. The move to ``submitted``
also checks the job lease (fencing), so a worker that lost its lease changes nothing.
"""

from __future__ import annotations

from collections.abc import AsyncIterator, Sequence
from contextlib import AbstractAsyncContextManager, asynccontextmanager
from datetime import datetime
from typing import TYPE_CHECKING, Any, Protocol

import psycopg
from launchwright.kernel import LaunchwrightError, libpq_url
from psycopg import sql
from psycopg.rows import DictRow, dict_row
from psycopg.types.json import Jsonb

from ..drivers.queue.contract import LedgerDriver, QueueDriver
from .cleanup import CLEANUP_CHUNK, delete_in_chunks
from .effect_page import MAX_PAGE_LIMIT, EffectPage, check_page
from .effects import Effect, check_fail_source, effect_of

if TYPE_CHECKING:
    # The postgres driver builds its ledger from this file, so the import goes one way.
    from ..drivers.queue.postgres import Connect, PostgresConfig


@asynccontextmanager
async def queue_connection(
    url: str, connect: Connect | None
) -> AsyncIterator[psycopg.AsyncConnection[DictRow]]:
    """One connection of the queue database: from ``connect`` (for example a pool), else a new
    one for this call."""
    if connect is not None:
        conn = await connect()
    else:
        try:
            conn = await psycopg.AsyncConnection.connect(
                libpq_url(url), autocommit=True, row_factory=dict_row
            )
        except psycopg.OperationalError as error:
            raise LaunchwrightError(
                "queue.postgres.connect",
                "cannot connect to the queue database",
                context={"key": "url"},
            ) from error
    async with conn:
        yield conn


class EffectStore(Protocol):
    """The ledger rows of one queue. ``FakeEffectStore`` and ``PostgresEffectStore`` implement
    it."""

    async def get(self, name: str, key: str) -> Effect | None:
        """The row of the pair, or None."""
        ...

    async def submit(
        self,
        effect_id: str,
        job_id: str,
        owner: str,
        name: str,
        key: str,
        policy: str,
        payload: dict[str, Any],
        allowed: Sequence[str],
    ) -> Effect | None:
        """Move the pair to ``submitted`` from ``allowed`` (a missing row counts as allowed),
        while ``owner`` holds the lease of ``job_id``. None when nothing changed."""
        ...

    async def lease_held(self, job_id: str, owner: str) -> bool:
        """True while ``owner`` holds a lease of ``job_id`` that has not ended."""
        ...

    async def confirm(self, effect_id: str, result: str) -> bool:
        """``submitted`` or ``uncertain`` to ``confirmed`` with ``result`` (JSON text)."""
        ...

    async def fail(self, effect_id: str, error: str, *, source: str = "submitted") -> bool:
        """``source`` to ``failed``."""
        ...

    async def uncertain(self, effect_id: str, error: str) -> bool:
        """``submitted`` to ``uncertain``. A ``reconcile`` effect is due for a check at once."""
        ...

    async def due(self, limit: int, names: Sequence[str], lease_ms: int) -> list[Effect]:
        """Claim the ``uncertain`` effects of policy ``reconcile`` whose check is due and whose
        name is in ``names``: their ``next_check_at`` moves ``lease_ms`` ahead, so a second pass
        skips them during the check."""
        ...

    async def orphans(self, names: Sequence[str], before: datetime, limit: int) -> list[Effect]:
        """Escalate the ``uncertain`` effects of policy ``reconcile`` whose check was due before
        ``before`` and whose name is not in ``names``: no pass of any app has a check for them.
        Return the escalated rows."""
        ...

    async def escalated(self, limit: int) -> list[Effect]:
        """The ``uncertain`` effects that wait for an operator: escalated ones and those of
        policy ``manual``. An ``idempotent`` one retries by itself."""
        ...

    async def checked(self, effect_id: str, next_check_at: datetime | None) -> bool:
        """Add 1 to ``checks`` of an ``uncertain`` effect and set ``next_check_at``. None stops
        the checks: the effect escalates to an operator."""
        ...

    async def prune(self, before: datetime, chunk: int = ...) -> int:
        """Delete the ``confirmed`` and ``failed`` effects settled before ``before`` whose job
        ended or is gone, at most ``chunk`` rows per statement. An ``uncertain`` effect stays.
        Return the count."""
        ...

    async def row(self, effect_id: str) -> Effect | None:
        """The row of one effect, or None."""
        ...

    async def page(
        self,
        *,
        state: str | None = None,
        name: str | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> EffectPage:
        """The effects of ``state`` and ``name`` (exact), newest first by ``created_at`` then
        ``id``, from ``offset``, with the count of all that match. A bad argument raises
        ``queue.effect.page``."""
        ...


class PostgresEffectStore:
    """The ledger in table ``effects_table`` next to job table ``table`` (psycopg 3, async)."""

    def __init__(
        self,
        config: PostgresConfig,
        connect: Connect | None = None,
        *,
        page_max: int = MAX_PAGE_LIMIT,
    ) -> None:
        """``page_max`` is the largest page of ``page`` (settings ``queue.effects.pageMax``)."""
        self.config = config
        self._connect = connect
        self._page_max = page_max

    def _conn(self) -> AbstractAsyncContextManager[psycopg.AsyncConnection[DictRow]]:
        return queue_connection(self.config.url, self._connect)

    def _q(self, text: str) -> sql.Composed:
        return sql.SQL(text).format(
            e=sql.Identifier(self.config.effects_table), t=sql.Identifier(self.config.table)
        )

    def _fence(self, job_id: str, owner: str) -> tuple[str, dict[str, Any]]:
        """A query with one row, column ``id`` (the ``job_id`` of the effect), while ``owner``
        holds a lease of ``job_id`` that has not ended."""
        return (
            "SELECT id FROM {t} WHERE id = %(job)s AND state = 'running'"
            " AND lease_owner = %(owner)s AND lease_until > now()",
            {"job": job_id, "owner": owner},
        )

    async def _one(self, text: str, params: dict[str, Any]) -> dict[str, Any] | None:
        async with self._conn() as conn:
            row = await (await conn.execute(self._q(text), params)).fetchone()
        return None if row is None else dict(row)

    async def get(self, name: str, key: str) -> Effect | None:
        row = await self._one(
            "SELECT * FROM {e} WHERE name = %(name)s AND key = %(key)s", {"name": name, "key": key}
        )
        return None if row is None else effect_of(row)

    async def submit(
        self,
        effect_id: str,
        job_id: str,
        owner: str,
        name: str,
        key: str,
        policy: str,
        payload: dict[str, Any],
        allowed: Sequence[str],
    ) -> Effect | None:
        fence, held = self._fence(job_id, owner)
        row = await self._one(
            f"WITH fence AS ({fence})"
            " INSERT INTO {e} AS e (id, job_id, name, key, state, policy, payload, calls, holder,"
            " submitted_at) SELECT %(id)s, fence.id, %(name)s, %(key)s, 'submitted', %(policy)s,"
            " %(payload)s, 1, %(holder)s, now() FROM fence"
            " ON CONFLICT (name, key) DO UPDATE SET state = 'submitted', job_id = excluded.job_id,"
            " policy = excluded.policy, payload = excluded.payload, calls = e.calls + 1,"
            " holder = excluded.holder, submitted_at = now(), settled_at = NULL,"
            " next_check_at = NULL WHERE e.state = ANY(%(allowed)s) RETURNING *",
            {
                **held,
                "id": effect_id,
                "holder": owner,
                "name": name,
                "key": key,
                "policy": policy,
                "payload": Jsonb(payload),
                "allowed": list(allowed),
            },
        )
        return None if row is None else effect_of(row)

    async def lease_held(self, job_id: str, owner: str) -> bool:
        fence, held = self._fence(job_id, owner)
        return await self._one(f"SELECT 1 AS held FROM ({fence}) AS fence", held) is not None

    async def confirm(self, effect_id: str, result: str) -> bool:
        row = await self._one(
            "UPDATE {e} SET state = 'confirmed', result = %(result)s::jsonb, settled_at = now(),"
            " next_check_at = NULL WHERE id = %(id)s AND state IN ('submitted', 'uncertain')"
            " RETURNING id",
            {"id": effect_id, "result": result},
        )
        return row is not None

    async def fail(self, effect_id: str, error: str, *, source: str = "submitted") -> bool:
        check_fail_source(source)
        row = await self._one(
            "UPDATE {e} SET state = 'failed', last_error = %(error)s, settled_at = now(),"
            " next_check_at = NULL WHERE id = %(id)s AND state = %(source)s RETURNING id",
            {"id": effect_id, "error": error, "source": source},
        )
        return row is not None

    async def uncertain(self, effect_id: str, error: str) -> bool:
        row = await self._one(
            "UPDATE {e} SET state = 'uncertain', last_error = %(error)s, next_check_at ="
            " CASE WHEN policy = 'reconcile' THEN now() END WHERE id = %(id)s"
            " AND state = 'submitted' RETURNING id",
            {"id": effect_id, "error": error},
        )
        return row is not None

    async def _many(self, text: str, params: dict[str, Any]) -> list[Effect]:
        async with self._conn() as conn:
            rows = await (await conn.execute(self._q(text), params)).fetchall()
        return [effect_of(dict(r)) for r in rows]

    async def due(self, limit: int, names: Sequence[str], lease_ms: int) -> list[Effect]:
        if not names:
            return []
        return await self._many(
            "WITH picked AS MATERIALIZED (SELECT id FROM {e}"
            " WHERE state = 'uncertain' AND policy = 'reconcile'"
            " AND next_check_at <= now() AND name = ANY(%(names)s) ORDER BY next_check_at"
            " LIMIT %(limit)s FOR UPDATE SKIP LOCKED)"
            " UPDATE {e} SET next_check_at = now() + %(lease)s * interval '1 millisecond'"
            " WHERE id IN (SELECT id FROM picked) RETURNING *",
            {"lease": lease_ms, "names": list(names), "limit": limit},
        )

    async def orphans(self, names: Sequence[str], before: datetime, limit: int) -> list[Effect]:
        return await self._many(
            "WITH picked AS MATERIALIZED (SELECT id FROM {e}"
            " WHERE state = 'uncertain' AND policy = 'reconcile'"
            " AND next_check_at < %(before)s::timestamptz AND NOT (name = ANY(%(names)s))"
            " ORDER BY next_check_at LIMIT %(limit)s FOR UPDATE SKIP LOCKED)"
            " UPDATE {e} SET next_check_at = NULL, checks = checks + 1"
            " WHERE id IN (SELECT id FROM picked) RETURNING *",
            {"before": before, "names": list(names), "limit": limit},
        )

    async def escalated(self, limit: int) -> list[Effect]:
        return await self._many(
            "SELECT * FROM {e} WHERE state = 'uncertain' AND next_check_at IS NULL"
            " AND policy <> 'idempotent' ORDER BY created_at LIMIT %(limit)s",
            {"limit": limit},
        )

    async def checked(self, effect_id: str, next_check_at: datetime | None) -> bool:
        row = await self._one(
            "UPDATE {e} SET checks = checks + 1, next_check_at = %(at)s::timestamptz"
            " WHERE id = %(id)s AND state = 'uncertain' RETURNING id",
            {"id": effect_id, "at": next_check_at},
        )
        return row is not None

    async def prune(self, before: datetime, chunk: int = CLEANUP_CHUNK) -> int:
        """Delete the ``confirmed`` and ``failed`` effects settled before ``before`` whose job
        ended or is gone. An ``uncertain`` effect stays. Return the count."""
        query = self._q(
            "DELETE FROM {e} WHERE id IN (SELECT e.id FROM {e} e"
            " WHERE e.state IN ('confirmed', 'failed') AND e.settled_at < %(before)s"
            " AND NOT EXISTS (SELECT 1 FROM {t} j"
            " WHERE j.id = e.job_id AND j.state NOT IN ('succeeded', 'dead', 'cancelled'))"
            " LIMIT %(limit)s) RETURNING id"
        )
        async with self._conn() as conn:
            return await delete_in_chunks(conn, query, before, chunk)

    async def row(self, effect_id: str) -> Effect | None:
        """The row of one effect, for tools and tests."""
        found = await self._one("SELECT * FROM {e} WHERE id = %(id)s", {"id": effect_id})
        return None if found is None else effect_of(found)

    async def page(
        self,
        *,
        state: str | None = None,
        name: str | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> EffectPage:
        check_page(state=state, name=name, limit=limit, offset=offset, max_limit=self._page_max)
        match = (
            " FROM {e} WHERE (%(state)s::text IS NULL OR state = %(state)s)"
            " AND (%(name)s::text IS NULL OR name = %(name)s)"
        )
        params = {"state": state, "name": name, "limit": limit, "offset": offset}
        rows_sql = f"SELECT *{match} ORDER BY created_at DESC, id DESC LIMIT %(limit)s"
        async with self._conn() as conn:
            cur = await conn.execute(self._q(rows_sql + " OFFSET %(offset)s"), params)
            rows = await cur.fetchall()
            cur = await conn.execute(self._q(f"SELECT count(*) AS total{match}"), params)
            total = await cur.fetchone()
        count = 0 if total is None else int(total["total"])
        return EffectPage([effect_of(dict(r)) for r in rows], count)


def effect_store(driver: QueueDriver) -> EffectStore | None:
    """The effect ledger of ``driver``: its member ``effects`` (``LedgerDriver``), or None for a
    driver without one."""
    return driver.effects if isinstance(driver, LedgerDriver) else None
