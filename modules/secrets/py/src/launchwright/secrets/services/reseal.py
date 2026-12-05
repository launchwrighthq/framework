"""Seal the values of a reseal plan again with the current key.

Each table runs in one transaction on rows locked for update. A value already in the framework
layout with the current key id is skipped. A value that ``read`` cannot open rolls back its table
and stops the run, except in a dry run, which reports every such value. No step prints, logs or
keeps a value.
"""

from __future__ import annotations

import json
import re
from collections.abc import Callable, Iterator, Mapping, Sequence
from contextlib import AbstractContextManager
from dataclasses import dataclass, field
from typing import Any, Protocol

from launchwright.kernel import LaunchwrightError

from .sealed_box import SealedBox

type Row = Mapping[str, Any]
type Reader = Callable[[str, Row], str]
"""Opens a stored value of the row and returns the plain text."""
type Context = Callable[[Row], str]
"""The AAD of a row, for example ``account:<id>``."""

VALUE_CODES = frozenset({"secrets.reseal.read", "secrets.reseal.changed"})
"""The codes of a failure of one value. A dry run reports each one and goes on."""
STOP_CODES = VALUE_CODES | {"secrets.reseal.db"}
"""The codes of a failure that rolls back its table and stops the run. The report still lists
the tables that committed before it."""
_NAME = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")


def column_label(table: str, column: str, json_path: tuple[str, ...]) -> str:
    """``table.column``, with ``#/key/key`` for a value at a JSON path."""
    path = "".join(f"/{key}" for key in json_path)
    return f"{table}.{column}" + (f"#{path}" if path else "")


def _plan_error(message: str) -> LaunchwrightError:
    return LaunchwrightError("secrets.reseal.plan", message)


def _check_table(table: str) -> None:
    parts = table.split(".")
    if len(parts) > 2 or not all(_NAME.match(p) for p in parts):
        raise _plan_error(f"the table {table!r} must be a SQL name or schema.table")


def _check_batch_size(size: object, what: str) -> None:
    if size is not None and (type(size) is not int or size < 1):
        raise _plan_error(f"{what} must be an integer of 1 or more, it is {size!r}")


def _texts(value: object, what: str) -> tuple[str, ...]:
    if not isinstance(value, tuple) or not all(isinstance(v, str) and v for v in value):
        raise _plan_error(f"{what} must be a tuple of non-empty texts")
    return value


@dataclass(frozen=True)
class ResealColumn:
    """One sealed column of a plan.

    ``id`` names the column, or a tuple of columns, that identifies a row. ``json_path`` holds
    the keys of a value nested in a JSON column; the write changes that value only. ``needs``
    names the columns that ``read`` and ``context`` use; with it, the store reads only the id
    columns, this column and ``needs``. Without it, the store reads every column.
    """

    table: str
    column: str
    read: Reader
    context: Context
    id: str | tuple[str, ...] = "id"
    json_path: tuple[str, ...] = ()
    needs: tuple[str, ...] | None = None

    def __post_init__(self) -> None:
        _check_table(self.table)
        if not isinstance(self.id, str | tuple) or not self.id:
            raise _plan_error(f"the id of {self.table}.{self.column} must be a name or a tuple")
        names = [self.column, *self.id_columns, *(self.needs or ())]
        if self.needs is not None:
            _texts(self.needs, f"the needs of {self.table}.{self.column}")
        for name in names:
            if not isinstance(name, str) or not _NAME.match(name):
                raise _plan_error(f"the column {name!r} of {self.table} must be a SQL name")
        if self.json_path:
            _texts(self.json_path, f"the json_path of {self.table}.{self.column}")

    @property
    def id_columns(self) -> tuple[str, ...]:
        return (self.id,) if isinstance(self.id, str) else self.id

    @property
    def label(self) -> str:
        return column_label(self.table, self.column, self.json_path)

    def row_id(self, row: Row) -> Any:
        """The id of the row: one value, or a tuple for a composite id."""
        values = tuple(row.get(name) for name in self.id_columns)
        return values[0] if isinstance(self.id, str) else values

    def value(self, row: Row) -> object:
        """The stored value: the column, or the value at ``json_path`` of its JSON document."""
        node = row.get(self.column)
        if not self.json_path or node is None:
            return node
        if isinstance(node, str | bytes):
            node = json.loads(node)
        for key in self.json_path:
            if isinstance(node, Mapping):
                node = node.get(key)
            elif isinstance(node, list) and key.isdigit() and int(key) < len(node):
                node = node[int(key)]
            else:
                return None
        return node


@dataclass(frozen=True)
class ResealTable:
    """SQL of one table of a plan: ``setup`` runs before its rows are read, ``teardown`` after
    the last write, both in the transaction of the table. For example, a trigger off and on.

    ``batch_size`` is the number of rows of each fetch for this table. It wins over the
    ``batch_size`` of the run. A wide row needs a smaller fetch.
    """

    table: str
    setup: tuple[str, ...] = ()
    teardown: tuple[str, ...] = ()
    batch_size: int | None = None

    def __post_init__(self) -> None:
        _check_table(self.table)
        _check_batch_size(self.batch_size, f"the batch_size of {self.table}")
        _texts(self.setup, f"the setup of {self.table}")
        _texts(self.teardown, f"the teardown of {self.table}")


type PlanEntry = ResealColumn | ResealTable


class ResealRows(Protocol):
    """The rows of one table inside its transaction."""

    def execute(self, statement: str) -> None:
        """Run one SQL statement of ``ResealTable.setup`` or ``teardown``."""
        ...

    def batches(
        self, columns: Sequence[str] | None, batch_size: int | None = None
    ) -> Iterator[list[Row]]:
        """The rows, locked for update, in batches. ``columns`` None reads every column.

        ``batch_size`` is the number of rows of each fetch; None keeps the size of the store.
        ``reseal`` passes it only when the plan or the run sets one.
        """
        ...

    def write(self, column: ResealColumn, row_id: Any, old: str, new: str) -> bool:
        """Write ``new`` while the row still holds ``old``. False when the row changed."""
        ...


class ResealStore(Protocol):
    def transaction(self, table: str, *, commit: bool) -> AbstractContextManager[ResealRows]:
        """One transaction on ``table``. It rolls back on an error, or when ``commit`` is False."""
        ...


@dataclass
class ColumnReport:
    table: str
    column: str
    read: int = 0
    sealed: int = 0
    skipped: int = 0
    failed: int = 0
    rolled_back: bool = False
    json_path: tuple[str, ...] = ()

    @property
    def label(self) -> str:
        return column_label(self.table, self.column, self.json_path)


@dataclass
class ResealReport:
    columns: list[ColumnReport] = field(default_factory=list)
    failures: list[LaunchwrightError] = field(default_factory=list)
    """Each failure. A run stops at the first one; a dry run reports every bad value."""
    dry_run: bool = False

    @property
    def failure(self) -> LaunchwrightError | None:
        return self.failures[0] if self.failures else None


@dataclass(frozen=True)
class TablePlan:
    table: ResealTable
    columns: list[ResealColumn]

    @property
    def read_columns(self) -> list[str] | None:
        """The columns to read, or None for every column when a column has no ``needs``."""
        names: dict[str, None] = {}
        for column in self.columns:
            if column.needs is None:
                return None
            names.update(dict.fromkeys((*column.id_columns, column.column, *column.needs)))
        return list(names)


def by_table(plan: Sequence[PlanEntry]) -> list[TablePlan]:
    """The columns of the plan grouped by table, in the order of the plan."""
    columns: dict[str, list[ResealColumn]] = {}
    tables: dict[str, ResealTable] = {}
    for entry in plan:
        if isinstance(entry, ResealTable):
            if entry.table in tables:
                raise _plan_error(f"the plan has two ResealTable entries for {entry.table}")
            tables[entry.table] = entry
        else:
            columns.setdefault(entry.table, []).append(entry)
    orphans = sorted(tables.keys() - columns.keys())
    if orphans:
        raise _plan_error(f"the ResealTable {orphans[0]} has no ResealColumn in the plan")
    return [TablePlan(tables.get(name, ResealTable(name)), cols) for name, cols in columns.items()]


def _id_text(row_id: Any) -> str:
    return ",".join(map(str, row_id)) if isinstance(row_id, tuple) else str(row_id)


def value_error(column: ResealColumn, row_id: Any, code: str, cause: str) -> LaunchwrightError:
    """The error that stops a table. It names the table, column and row, never the value."""
    ids = ",".join(column.id_columns)
    context = {"table": column.table, "column": column.column, "row": _id_text(row_id)}
    if column.json_path:
        context["path"] = "/".join(column.json_path)
    return LaunchwrightError(
        code,
        f"cannot reseal {column.label} of row {ids}={_id_text(row_id)}: {cause};"
        f" table {column.table} rolled back",
        context=context,
    )


def _cause(error: Exception) -> str:
    """A label of the error that holds no value: the code of a LaunchwrightError, else the type."""
    return error.code if isinstance(error, LaunchwrightError) else type(error).__name__


def sealed_again(box: SealedBox, column: ResealColumn, row: Row, value: str) -> str:
    """The value opened by the reader of the column and sealed with the current key."""
    try:
        aad = column.context(row)
        plain = column.read(value, row)
        if not isinstance(plain, str):
            raise TypeError("the reader returned no text")
        sealed = box.seal(plain, aad)
        box.open(sealed, aad)
    except Exception as error:
        row_id = column.row_id(row)
        raise value_error(column, row_id, "secrets.reseal.read", _cause(error)) from error
    return sealed


def _stored_value(column: ResealColumn, row: Row) -> object:
    try:
        return column.value(row)
    except ValueError as error:
        cause = f"the column is not JSON ({type(error).__name__})"
        raise value_error(column, column.row_id(row), "secrets.reseal.read", cause) from error


def _reseal_row(box: SealedBox, rows: ResealRows, row: Row, column: ResealColumn) -> bool:
    """Seal one value again. False for a value that stays: null, empty or current."""
    value = _stored_value(column, row)
    if value is None or value == "" or (isinstance(value, str) and box.is_current(value)):
        return False
    row_id = column.row_id(row)
    if not isinstance(value, str):
        raise value_error(column, row_id, "secrets.reseal.read", "the value is not text")
    if not rows.write(column, row_id, value, sealed_again(box, column, row, value)):
        raise value_error(column, row_id, "secrets.reseal.changed", "the row changed")
    return True


def _reseal_batch(
    box: SealedBox,
    rows: ResealRows,
    batch: list[Row],
    column: ResealColumn,
    report: ColumnReport,
    collect: list[LaunchwrightError] | None,
) -> None:
    """``collect`` is the failure list of a dry run: a value failure goes there, not up."""
    for row in batch:
        report.read += 1
        try:
            sealed = _reseal_row(box, rows, row, column)
        except LaunchwrightError as error:
            report.failed += 1
            if collect is None or error.code not in VALUE_CODES:
                raise
            collect.append(error)
            continue
        if sealed:
            report.sealed += 1
        else:
            report.skipped += 1


def _reseal_table(
    box: SealedBox,
    store: ResealStore,
    plan: TablePlan,
    reports: list[ColumnReport],
    collect: list[LaunchwrightError] | None,
    batch_size: int | None,
) -> None:
    size = plan.table.batch_size or batch_size
    with store.transaction(plan.table.table, commit=collect is None) as rows:
        for statement in plan.table.setup:
            rows.execute(statement)
        columns = plan.read_columns
        batches = rows.batches(columns) if size is None else rows.batches(columns, size)
        for batch in batches:
            for column, column_report in zip(plan.columns, reports, strict=True):
                _reseal_batch(box, rows, batch, column, column_report, collect)
        for statement in plan.table.teardown:
            rows.execute(statement)


def reseal(
    plan: Sequence[PlanEntry],
    box: SealedBox,
    store: ResealStore,
    *,
    dry_run: bool = False,
    batch_size: int | None = None,
) -> ResealReport:
    """Run the plan table by table. The first failure rolls back its table and stops the run.

    A dry run writes nothing and goes on after a failure, so ``failures`` lists every bad value.
    ``batch_size`` sets the rows of each fetch for a table whose ``ResealTable`` sets none.
    Without both, the store keeps its own size (1000 for the Postgres store).
    """
    _check_batch_size(batch_size, "the batch size")
    report = ResealReport(dry_run=dry_run)
    for table in by_table(plan):
        reports = [ColumnReport(c.table, c.column, json_path=c.json_path) for c in table.columns]
        report.columns.extend(reports)
        try:
            collect = report.failures if dry_run else None
            _reseal_table(box, store, table, reports, collect, batch_size)
        except LaunchwrightError as error:
            if error.code not in STOP_CODES:
                raise
            for column_report in reports:
                column_report.rolled_back = True
            report.failures.append(error)
            if not dry_run:
                break
    return report
