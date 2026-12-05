"""The Postgres store of ``reseal``: one psycopg transaction per table, rows locked for update."""

from __future__ import annotations

from collections.abc import Callable, Iterator, Sequence
from contextlib import contextmanager
from typing import Any

import psycopg
from launchwright.kernel import LaunchwrightError, libpq_url
from psycopg import sql
from psycopg.conninfo import make_conninfo
from psycopg.rows import dict_row

from ..settings import DEFAULT_BATCH_SIZE
from .reseal import ResealColumn, ResealRows, Row

_CURSOR = "lw_reseal_rows"

type Connect = Callable[[], psycopg.Connection[Any]]


def _table(name: str) -> sql.Identifier:
    return sql.Identifier(*name.split("."))


class PostgresRows:
    def __init__(self, conn: psycopg.Connection[Any], table: str, batch: int) -> None:
        self._conn = conn
        self._table = table
        self._batch = batch

    def execute(self, statement: str) -> None:
        # The statement is SQL of the project plan (ResealTable), never a value of a row.
        self._conn.execute(sql.SQL(statement))

    def batches(
        self, columns: Sequence[str] | None, batch_size: int | None = None
    ) -> Iterator[list[Row]]:
        """The rows through a server-side cursor, ``batch_size`` (else ``batch``) rows per fetch."""
        size = batch_size or self._batch
        names = (
            sql.SQL("*") if columns is None else sql.SQL(", ").join(map(sql.Identifier, columns))
        )
        query = sql.SQL("select {} from {} for update").format(names, _table(self._table))
        with self._conn.cursor(name=_CURSOR, row_factory=dict_row) as cursor:
            cursor.execute(query)
            while batch := cursor.fetchmany(size):
                yield list(batch)

    def write(self, column: ResealColumn, row_id: Any, old: str, new: str) -> bool:
        ids = column.id_columns
        where = sql.SQL(" and ").join(sql.SQL("{} = %s").format(sql.Identifier(c)) for c in ids)
        id_values = row_id if isinstance(row_id, tuple) else (row_id,)
        target = sql.Identifier(column.column)
        if not column.json_path:
            query = sql.SQL("update {t} set {c} = %s where {w} and {c} = %s")
            params: tuple[Any, ...] = (new, *id_values, old)
        else:
            # jsonb_set changes the one value and keeps the rest of the document. A json column
            # takes the result through the assignment cast, so it holds the jsonb text form.
            query = sql.SQL(
                "update {t} set {c} = jsonb_set({c}::jsonb, %s::text[], to_jsonb(%s::text))"
                " where {w} and {c}::jsonb #>> %s::text[] = %s"
            )
            path = list(column.json_path)
            params = (path, new, *id_values, path, old)
        statement = query.format(t=_table(self._table), c=target, w=where)
        return self._conn.execute(statement, params).rowcount == 1


class PostgresResealStore:
    """Opens one connection per table. ``schema`` becomes the ``search_path``, as in ``db``.

    ``batch_size`` is the number of rows of each fetch of the server-side cursor. ``connect``
    replaces the connection of ``url`` and ``schema``: it gives a new connection on each call.
    """

    def __init__(
        self,
        url: str,
        schema: str = "public",
        *,
        batch_size: int = DEFAULT_BATCH_SIZE,
        connect: Connect | None = None,
    ) -> None:
        if batch_size < 1:
            raise LaunchwrightError(
                "secrets.reseal.plan", f"the batch size must be 1 or more, it is {batch_size}"
            )
        options = {} if schema == "public" else {"options": f"-c search_path={schema}"}
        self._conninfo = make_conninfo(libpq_url(url), **options)
        self._batch_size = batch_size
        self._connect = connect

    @property
    def batch_size(self) -> int:
        """The rows of each fetch of a table without its own ``batch_size``."""
        return self._batch_size

    def _open(self) -> psycopg.Connection[Any]:
        if self._connect is not None:
            return self._connect()
        return psycopg.connect(self._conninfo)

    @contextmanager
    def transaction(self, table: str, *, commit: bool) -> Iterator[ResealRows]:
        # The psycopg block commits at its end and rolls back on an error.
        try:
            with self._open() as conn:
                yield PostgresRows(conn, table, self._batch_size)
                if not commit:
                    conn.rollback()
        except psycopg.Error as error:
            # The message of a database error can quote a value, so only its type and state go out.
            raise LaunchwrightError(
                "secrets.reseal.db",
                f"the database failed on table {table}: {type(error).__name__}"
                f" (sqlstate {error.sqlstate or 'none'})",
                context={"table": table},
            ) from error
