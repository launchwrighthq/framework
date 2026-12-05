"""A job, inbound, effect and outbox table set with random names, for one test."""

from __future__ import annotations

import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass

import psycopg
import sqlalchemy as sa
from launchwright.queue.testing import (
    effects_table_sql,
    inbound_table_sql,
    jobs_table_sql,
    outbox_table_sql,
)
from sqlalchemy.pool import NullPool


@dataclass(frozen=True)
class QueueTables:
    url: str
    jobs: str
    inbound: str
    effects: str
    outbox: str

    @property
    def config(self) -> dict[str, str]:
        """The config of a postgres driver on these tables."""
        return {
            "url": self.url,
            "table": self.jobs,
            "inboundTable": self.inbound,
            "effectsTable": self.effects,
        }

    def sync_engine(self) -> sa.Engine:
        """A sync SQLAlchemy engine on psycopg 3."""
        url = self.url.replace("postgresql://", "postgresql+psycopg://", 1)
        return sa.create_engine(url, poolclass=NullPool)

    def rows(self, table: str, order: str = "created_at") -> list[dict[str, object]]:
        """Every row of ``table``, without the id and time columns."""
        with psycopg.connect(self.url) as conn:
            cur = conn.execute(f'SELECT * FROM "{table}" ORDER BY {order}'.encode())
            names = [c.name for c in cur.description or []]
            skip = {"id", "created_at", "updated_at", "run_at", "occurred_at", "available_at"}
            return [
                {n: v for n, v in zip(names, row, strict=True) if n not in skip}
                for row in cur.fetchall()
            ]


@contextmanager
def queue_tables(url: str) -> Iterator[QueueTables]:
    """Create the tables, and drop them after the test."""
    base = f"lwq_w_{uuid.uuid4().hex[:10]}"
    found = QueueTables(url, base, f"{base}_in", f"{base}_fx", f"{base}_ob")
    ddl = [
        *jobs_table_sql(found.jobs),
        *inbound_table_sql(found.inbound),
        *effects_table_sql(found.effects),
        *outbox_table_sql(found.outbox),
    ]
    with psycopg.connect(url, autocommit=True) as conn:
        for statement in ddl:
            conn.execute(statement.encode())
    try:
        yield found
    finally:
        with psycopg.connect(url, autocommit=True) as conn:
            tables = [found.jobs, found.inbound, found.effects, f"{found.outbox}_deliveries"]
            names = ", ".join(f'"{t}"' for t in [*tables, found.outbox])
            conn.execute(f"DROP TABLE IF EXISTS {names}".encode())
