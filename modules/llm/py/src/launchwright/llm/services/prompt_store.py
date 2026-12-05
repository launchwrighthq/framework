"""The optional override layer of the prompt folder: ``llm_prompts`` rows, newest version per path.

Python reads the overrides that ``lw llm`` or the TS console writes; it does not write them.
"""

from __future__ import annotations

from launchwright.kernel import Clock, SystemClock, libpq_url
from psycopg import sql

from .connection import Connect, open_connection
from .ledger import table_name
from .prompts import Library


class PostgresPromptOverrides:
    """The newest override of each path, in memory for ``cache_ms``. ``url`` takes the libpq form
    or the SQLAlchemy form ``postgresql+psycopg://``. Pass ``connect`` (for example a pool) to
    reuse connections."""

    def __init__(
        self,
        url: str,
        table: str = "llm_prompts",
        cache_ms: int = 30_000,
        clock: Clock | None = None,
        *,
        connect: Connect | None = None,
    ) -> None:
        self._connect = connect
        self.url = libpq_url(url)
        self.table = table_name(table, "llm.prompts")
        self.cache_ms = cache_ms
        self.clock: Clock = clock or SystemClock()
        self._cached: tuple[float, dict[str, str]] | None = None

    async def latest(self) -> dict[str, str]:
        now = self.clock.timestamp()
        if self._cached is not None and (now - self._cached[0]) * 1000 < self.cache_ms:
            return self._cached[1]
        query = sql.SQL(
            "SELECT DISTINCT ON (path) path, body FROM {t} ORDER BY path, version DESC"
        ).format(t=sql.Identifier(self.table))
        async with await open_connection(self._connect, self.url) as conn:
            rows = await (await conn.execute(query)).fetchall()
        out = {str(path): str(body) for path, body in rows}
        self._cached = (now, out)
        return out

    async def library(self, base: Library) -> Library:
        overrides = await self.latest()
        return base.with_overrides(overrides) if overrides else base
