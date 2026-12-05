"""An in-memory ``ResealStore``: each transaction works on a copy and keeps it only on commit."""

from __future__ import annotations

import base64
import copy
from collections.abc import Iterator, Sequence
from contextlib import contextmanager
from typing import Any

from launchwright.kernel import LaunchwrightError
from launchwright.secrets import ResealColumn, ResealRows, Row

KEY = base64.b64encode(bytes([1]) * 32).decode()
KEY_2 = base64.b64encode(bytes([3]) * 32).decode()
INDEX_KEY = base64.b64encode(bytes([2]) * 32).decode()


def _set_path(document: dict[str, Any], path: tuple[str, ...], value: str) -> None:
    node = document
    for key in path[:-1]:
        node = node[key]
    node[path[-1]] = value


class MemoryRows:
    def __init__(self, store: MemoryStore, rows: list[dict[str, Any]]) -> None:
        self._store = store
        self._rows = rows

    def execute(self, statement: str) -> None:
        self._store.statements.append(statement)

    def batches(
        self, columns: Sequence[str] | None, batch_size: int | None = None
    ) -> Iterator[list[Row]]:
        self._store.read_columns.append(None if columns is None else list(columns))
        rows = [
            copy.deepcopy(row if columns is None else {c: row[c] for c in columns})
            for row in self._rows
        ]
        size = batch_size or self._store.batch_size
        for start in range(0, len(rows), size):
            self._store.statements.append(f"fetch {size}")
            yield rows[start : start + size]

    def write(self, column: ResealColumn, row_id: Any, old: str, new: str) -> bool:
        ids = row_id if isinstance(row_id, tuple) else (row_id,)
        for row in self._rows:
            if tuple(row[c] for c in column.id_columns) != ids or row_id in self._store.stale:
                continue
            if column.value(row) != old:
                return False
            if column.json_path:
                _set_path(row[column.column], column.json_path, new)
            else:
                row[column.column] = new
            return True
        return False


class MemoryStore:
    """``stale`` holds row ids whose compare-and-set write finds a changed row. ``down`` holds
    tables whose transaction fails with ``secrets.reseal.db``, as the Postgres store does.
    ``statements`` records each setup and teardown statement and each fetch, in order."""

    def __init__(
        self,
        tables: dict[str, list[dict[str, Any]]],
        stale: set[Any] | None = None,
        down: set[str] | None = None,
        batch_size: int = 1000,
    ):
        self.tables = tables
        self.stale = stale or set()
        self.down = down or set()
        self.batch_size = batch_size
        self.transactions: list[str] = []
        self.statements: list[str] = []
        self.read_columns: list[list[str] | None] = []

    @contextmanager
    def transaction(self, table: str, *, commit: bool) -> Iterator[ResealRows]:
        self.transactions.append(table)
        if table in self.down:
            message = f"the database failed on table {table}"
            raise LaunchwrightError("secrets.reseal.db", message, context={"table": table})
        work = copy.deepcopy(self.tables[table])
        yield MemoryRows(self, work)
        if commit:
            self.tables[table] = work


def legacy(plain: str) -> str:
    """A legacy value: ``legacy:`` + base64 of the text."""
    return "legacy:" + base64.b64encode(plain.encode()).decode()


def open_legacy(value: str, row: Row) -> str:
    if not value.startswith("legacy:"):
        raise ValueError(f"not a legacy value: {value}")
    return base64.b64decode(value[len("legacy:") :], validate=True).decode()


def account_context(row: Row) -> str:
    return f"account:{row['id']}"
