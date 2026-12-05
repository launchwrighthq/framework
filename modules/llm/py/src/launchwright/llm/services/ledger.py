"""The usage ledger: one row per attempt, in the ``llm_calls`` table that TS writes too."""

from __future__ import annotations

import dataclasses
import re
from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal
from typing import Any, Protocol

import psycopg
from launchwright.kernel import LaunchwrightError, libpq_url
from psycopg import sql

from .connection import Connect, open_connection

_TABLE = re.compile(r"^[a-z_][a-z0-9_]{0,62}$")


@dataclass
class LedgerRow:
    """One ledger row. Field names match the ``llm_calls`` columns."""

    started_at: datetime
    task: str
    modality: str
    profile: str
    driver: str
    model: str
    chain_position: int
    attempt: int
    status: str
    latency_ms: int
    images: int = 0
    request_chars: int = 0
    response_chars: int = 0
    input_tokens: int | None = None
    output_tokens: int | None = None
    cache_read_tokens: int | None = None
    cache_write_tokens: int | None = None
    thinking_tokens: int | None = None
    audio_ms: int | None = None
    cost_usd: Decimal | None = None
    prompt_name: str | None = None
    prompt_hash: str | None = None
    tenant_id: str | None = None
    actor: str | None = None
    job_id: str | None = None
    http_status: int | None = None
    error_kind: str | None = None
    error: str | None = None
    stop_reason: str | None = None
    """The stop reason of the answer, failed checks included. None without an answer."""


class LedgerSink(Protocol):
    async def record(self, row: LedgerRow) -> None: ...


class MemoryLedger:
    """Keeps rows in memory, for tests."""

    def __init__(self) -> None:
        self.rows: list[LedgerRow] = []

    async def record(self, row: LedgerRow) -> None:
        self.rows.append(row)


def table_name(name: str, key: str = "llm.calls") -> str:
    if not _TABLE.match(name):
        raise LaunchwrightError(
            "llm.ledger.table",
            f"{name!r} is not a valid table name for {key}",
            context={"key": key},
        )
    return name


class PostgresLedger:
    """Writes each row to ``llm_calls`` (or the table map name) with psycopg. ``id`` takes the
    SQL default. ``url`` takes the libpq form or the SQLAlchemy form ``postgresql+psycopg://``.
    Pass ``connect`` (for example a pool) to reuse connections."""

    def __init__(
        self, url: str, table: str = "llm_calls", *, connect: Connect | None = None
    ) -> None:
        self.url = libpq_url(url)
        self.table = table_name(table)
        self._connect = connect

    async def record(
        self, row: LedgerRow, *, conn: psycopg.AsyncConnection[Any] | None = None
    ) -> None:
        """Write ``row``. With ``conn``, the row joins the open transaction of the caller, and
        a rollback there removes it. Without it, the row commits on its own connection."""
        values = dataclasses.asdict(row)
        columns = list(values)
        query = sql.SQL("INSERT INTO {t} ({c}) VALUES ({v})").format(
            t=sql.Identifier(self.table),
            c=sql.SQL(", ").join(sql.Identifier(c) for c in columns),
            v=sql.SQL(", ").join(sql.Placeholder() for _ in columns),
        )
        params = [values[c] for c in columns]
        if conn is not None:
            await conn.execute(query, params)
            return
        async with await open_connection(self._connect, self.url, autocommit=True) as own:
            await own.execute(query, params)
