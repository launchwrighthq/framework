"""The cleanup deletes of retention, in chunks: no statement holds its locks for the whole run.

TS twin: ``services/cleanup.mts``. A cleanup statement takes ``%(before)s`` and ``%(limit)s``,
deletes at most ``limit`` rows and returns one row per deleted row.
"""

from __future__ import annotations

from datetime import datetime

import psycopg
from psycopg import sql
from psycopg.rows import DictRow

#: The most rows that one cleanup statement deletes.
CLEANUP_CHUNK = 1_000


async def delete_in_chunks(
    conn: psycopg.AsyncConnection[DictRow],
    query: sql.Composed,
    before: datetime,
    size: int = CLEANUP_CHUNK,
) -> int:
    """Run ``query`` until a statement deletes fewer than ``size`` rows. Return the count.

    Each statement commits alone on an autocommit connection.
    """
    total = 0
    while True:
        cur = await conn.execute(query, {"before": before, "limit": size})
        deleted = len(await cur.fetchall())
        total += deleted
        if deleted < size:
            return total
