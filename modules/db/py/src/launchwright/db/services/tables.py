"""SQLAlchemy tables from the merged schema snapshot (contract ``db``).

``lw db schema`` writes the snapshot. The format is in ``modules/db/README.md``.
"""

from __future__ import annotations

import json
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

import sqlalchemy as sa
from launchwright.db.services.column_types import Enums, TypeSpec, column_type
from launchwright.db.services.runtime import (
    json_default,
    unix_seconds,
    utc_now,
    uuid4,
    uuidv7,
)
from launchwright.kernel import LaunchwrightError
from pydantic import BaseModel, ConfigDict, ValidationError
from sqlalchemy.schema import SchemaItem

SNAPSHOT_VERSION = 1
PERSONAL = "personal"
"""The key of ``Column.info`` that holds the wipe of a personal column."""
SOFT_DELETE = "soft_delete"
"""The key of ``Table.info`` that is True for a soft-delete table."""
DEFAULT_TENANT_ID = "00000000-0000-0000-0000-000000000000"


class JsonLiteralDefault(BaseModel):
    model_config = ConfigDict(extra="forbid")

    literal: Any
    """The JSON value. Each insert gets its own copy."""


RuntimeName = Literal["uuidv7", "now", "uuid4", "unixSeconds"]


class SnapshotColumn(BaseModel):
    key: str
    name: str
    type: str
    notNull: bool
    primaryKey: bool
    unique: bool
    default: str | None
    runtimeDefault: RuntimeName | JsonLiteralDefault | None = None
    """The default that the writer computes at insert time."""
    nullAs: Literal["sql", "json"] | None = None
    """A JSON column: ``sql`` writes ``None`` as SQL NULL. Absent or ``json``: the JSON null."""
    personal: Literal["null", "hash", "json-null"] | None = None
    """A personal column: how erasure wipes it. Absent: no personal data."""


class SnapshotIndex(BaseModel):
    name: str | None
    columns: list[str]
    unique: bool
    desc: list[str] = []
    """The columns in descending order."""
    nullsFirst: list[str] = []
    """The columns with NULLS FIRST. The others have NULLS LAST."""
    where: str | None = None
    """The condition of a partial index, as SQL text with bare column names."""

    @property
    def plain(self) -> bool:
        """True for an index with ascending columns, NULLS LAST and no condition."""
        return not self.desc and not self.nullsFirst and self.where is None


class SnapshotUnique(BaseModel):
    name: str | None
    columns: list[str]


class SnapshotForeignKey(BaseModel):
    name: str | None = None
    """None: Drizzle names it ``<table>_<columns>_<foreign table>_<foreign columns>_fk``."""
    columns: list[str]
    table: str
    foreignColumns: list[str]
    onDelete: str | None
    onUpdate: str | None


class SnapshotCheck(BaseModel):
    name: str
    expression: str
    """The condition as SQL text with bare column names."""


class SnapshotTable(BaseModel):
    module: str
    key: str
    identifier: str
    name: str
    tenantScoped: bool
    softDelete: bool = False
    """True: the table has ``deleted_at``, and its unique indexes skip the deleted rows."""
    columns: list[SnapshotColumn]
    primaryKey: list[str]
    indexes: list[SnapshotIndex]
    uniques: list[SnapshotUnique]
    foreignKeys: list[SnapshotForeignKey]
    checks: list[SnapshotCheck] = []


class Snapshot(BaseModel):
    version: Literal[1]
    dialect: Literal["postgresql"]
    tables: list[SnapshotTable]
    enums: dict[str, list[str]] = {}
    """Each Postgres enum type that a column names, with its values in order."""


def read_snapshot(source: str | Path | Mapping[str, Any]) -> Snapshot:
    """Read a snapshot from a file path or a parsed mapping.

    Raises ``LaunchwrightError('db.snapshot.invalid')`` for a file that does not match the format.
    """
    where = str(source) if isinstance(source, str | Path) else "the snapshot mapping"
    try:
        data = (
            json.loads(Path(source).read_text(encoding="utf-8"))
            if isinstance(source, str | Path)
            else dict(source)
        )
        return Snapshot.model_validate(data)
    except (OSError, json.JSONDecodeError, ValidationError) as error:
        raise LaunchwrightError(
            "db.snapshot.invalid",
            f"cannot read the schema snapshot {where}: {error}",
            context={"snapshot": where},
        ) from error


def _index_name(table: str, columns: list[str], suffix: str) -> str:
    return f"{table}_{'_'.join(columns)}_{suffix}"


def _action(value: str | None) -> str | None:
    return value.upper() if value else None


@dataclass(frozen=True)
class _ColumnArgs:
    name: str
    type: TypeSpec
    primary_key: bool
    nullable: bool
    server_default: str | None
    default: _Default | None
    personal: str | None
    """How erasure wipes the column, or None for a column with no personal data."""


@dataclass(frozen=True)
class _Default:
    name: str
    """The name that ``tables.py`` imports from ``launchwright.db``."""
    code: str
    """The source of the ``default=`` value in ``tables.py``."""
    make: Callable[[], object]


RUNTIME_DEFAULTS: dict[str, Callable[[], object]] = {
    "uuidv7": uuidv7,
    "utc_now": utc_now,
    "uuid4": uuid4,
    "unix_seconds": unix_seconds,
}
"""The functions that ``default=`` names, by the name that ``tables.py`` imports."""

_RUNTIME_NAMES = {
    "uuidv7": "uuidv7",
    "now": "utc_now",
    "uuid4": "uuid4",
    "unixSeconds": "unix_seconds",
}


def _default(runtime: str | JsonLiteralDefault | None) -> _Default | None:
    if runtime is None:
        return None
    if isinstance(runtime, JsonLiteralDefault):
        code = f"json_default({runtime.literal!r})"
        return _Default("json_default", code, json_default(runtime.literal))
    name = _RUNTIME_NAMES[runtime]
    return _Default(name, name, RUNTIME_DEFAULTS[name])


_JSON_TYPES = ("sa.JSON", "postgresql.JSON", "postgresql.JSONB")


def _column_type(t: SnapshotTable, c: SnapshotColumn, enums: Enums) -> TypeSpec:
    spec = column_type(t.name, c.name, c.type, enums)
    if c.nullAs != "sql":
        return spec
    if spec.name not in _JSON_TYPES:
        raise LaunchwrightError(
            "db.snapshot.invalid",
            f'Table {t.name}, column {c.name}: nullAs "sql" needs a json or jsonb column, not'
            f' "{c.type}".',
            context={"table": t.name, "column": c.name, "type": c.type},
        )
    return TypeSpec(spec.name, spec.args, {**spec.kwargs, "none_as_null": True})


def _columns(t: SnapshotTable, enums: Enums) -> list[_ColumnArgs]:
    return [
        _ColumnArgs(
            name=c.name,
            type=_column_type(t, c, enums),
            primary_key=c.primaryKey,
            nullable=not c.notNull,
            server_default=c.default,
            default=_default(c.runtimeDefault),
            personal=c.personal,
        )
        for c in t.columns
    ]


def _uniques(t: SnapshotTable) -> list[tuple[str, list[str]]]:
    out = [(_index_name(t.name, [c.name], "unique"), [c.name]) for c in t.columns if c.unique]
    out += [(u.name or _index_name(t.name, u.columns, "unique"), u.columns) for u in t.uniques]
    return out


def _fk_name(t: SnapshotTable, fk: SnapshotForeignKey) -> str:
    if fk.name:
        return fk.name
    return f"{t.name}_{'_'.join(fk.columns)}_{fk.table}_{'_'.join(fk.foreignColumns)}_fk"


def build_table(t: SnapshotTable, metadata: sa.MetaData, enums: Enums | None = None) -> sa.Table:
    """Build one SQLAlchemy table with the physical name of the snapshot.

    ``enums`` holds the enum types of the snapshot. A SQL type with no mapping raises
    ``db.type.unknown``.
    """
    items: list[SchemaItem] = [
        sa.Column(
            c.name,
            c.type.build(),
            primary_key=c.primary_key,
            nullable=c.nullable,
            server_default=sa.text(c.server_default) if c.server_default is not None else None,
            default=c.default.make if c.default is not None else None,
            info=_column_info(c),
        )
        for c in _columns(t, enums or {})
    ]
    if t.primaryKey:
        items.append(sa.PrimaryKeyConstraint(*t.primaryKey))
    items += [sa.UniqueConstraint(*cols, name=name) for name, cols in _uniques(t)]
    items += [
        sa.ForeignKeyConstraint(
            fk.columns,
            [f"{fk.table}.{c}" for c in fk.foreignColumns],
            name=_fk_name(t, fk),
            ondelete=_action(fk.onDelete),
            onupdate=_action(fk.onUpdate),
        )
        for fk in t.foreignKeys
    ]
    items += [sa.CheckConstraint(c.expression, name=c.name) for c in t.checks]
    items += [
        sa.Index(i.name or _index_name(t.name, i.columns, "index"), *i.columns, unique=i.unique)
        for i in t.indexes
        if i.plain
    ]
    table = sa.Table(t.name, metadata, *items, info=_table_info(t))
    for i in t.indexes:
        if not i.plain:
            _ordered_index(table, i, t.name)
    return table


def _column_info(c: _ColumnArgs) -> dict[str, str]:
    """The ``info`` of a column: ``personal`` names its wipe. Empty for other columns."""
    return {PERSONAL: c.personal} if c.personal else {}


def _table_info(t: SnapshotTable) -> dict[str, bool]:
    """The ``info`` of a table: ``soft_delete`` for a soft-delete table. Empty for other tables."""
    return {SOFT_DELETE: True} if t.softDelete else {}


def _ordered_column(table: sa.Table, i: SnapshotIndex, name: str) -> sa.ColumnElement[Any]:
    """One index column with its order and its NULLS place, as the snapshot gives them."""
    column: sa.ColumnElement[Any] = table.c[name]
    column = column.desc() if name in i.desc else column.asc()
    return column.nulls_first() if name in i.nullsFirst else column.nulls_last()


def _ordered_index(table: sa.Table, i: SnapshotIndex, table_name: str) -> sa.Index:
    """An index with DESC columns, NULLS FIRST columns or a WHERE condition. It joins ``table``."""
    return sa.Index(
        i.name or _index_name(table_name, i.columns, "index"),
        *(_ordered_column(table, i, c) for c in i.columns),
        unique=i.unique,
        postgresql_where=sa.text(i.where) if i.where is not None else None,
    )


def load_tables(
    snapshot_path: str | Path, metadata: sa.MetaData | None = None
) -> dict[str, sa.Table]:
    """Load the tables of a snapshot file, keyed by identifier (``<module>_<key>``).

    The key stays the same when the table map renames a table; ``table.name`` is the physical
    name. All tables share ``metadata`` (a new one when it is None), so foreign keys resolve.
    """
    snapshot = read_snapshot(snapshot_path)
    meta = metadata if metadata is not None else sa.MetaData()
    return {t.identifier: build_table(t, meta, snapshot.enums) for t in snapshot.tables}


def render_tables_py(snapshot: Snapshot) -> str:
    """The source of a ``tables.py`` module with one ``sa.Table`` per snapshot table."""
    columns = {t.identifier: _columns(t, snapshot.enums) for t in snapshot.tables}
    uses_pg = any(c.type.uses_postgresql for cols in columns.values() for c in cols)
    defaults = sorted({c.default.name for cols in columns.values() for c in cols if c.default})
    lines = [
        "# ruff: noqa: E501, RUF022",
        '"""Generated by launchwright.db from the merged schema snapshot. Do not edit."""',
        "",
        "import sqlalchemy as sa",
    ]
    if defaults:
        lines.append(f"from launchwright.db import {', '.join(defaults)}")
    if uses_pg:
        lines.append("from sqlalchemy.dialects import postgresql")
    names = ["metadata", *(t.identifier for t in snapshot.tables)]
    lines += ["", f"__all__ = {names!r}", "", "metadata = sa.MetaData()", ""]
    for t in snapshot.tables:
        lines += ["", f"{t.identifier} = sa.Table(", f"    {t.name!r},", "    metadata,"]
        for c in columns[t.identifier]:
            args = [repr(c.name), c.type.code()]
            if c.primary_key:
                args.append("primary_key=True")
            args.append(f"nullable={c.nullable}")
            if c.server_default is not None:
                args.append(f"server_default=sa.text({c.server_default!r})")
            if c.default is not None:
                args.append(f"default={c.default.code}")
            if c.personal:
                args.append(f"info={_column_info(c)!r}")
            lines.append(f"    sa.Column({', '.join(args)}),")
        if t.primaryKey:
            lines.append(f"    sa.PrimaryKeyConstraint({', '.join(map(repr, t.primaryKey))}),")
        for name, cols in _uniques(t):
            lines.append(f"    sa.UniqueConstraint({', '.join(map(repr, cols))}, name={name!r}),")
        for fk in t.foreignKeys:
            refs = [f"{fk.table}.{c}" for c in fk.foreignColumns]
            lines.append(
                f"    sa.ForeignKeyConstraint({fk.columns!r}, {refs!r}, name={_fk_name(t, fk)!r}, "
                f"ondelete={_action(fk.onDelete)!r}, onupdate={_action(fk.onUpdate)!r}),"
            )
        for check in t.checks:
            lines.append(f"    sa.CheckConstraint({check.expression!r}, name={check.name!r}),")
        for i in t.indexes:
            if not i.plain:
                continue
            index_name = i.name or _index_name(t.name, i.columns, "index")
            index_cols = ", ".join(map(repr, i.columns))
            lines.append(f"    sa.Index({index_name!r}, {index_cols}, unique={i.unique}),")
        if t.softDelete:
            lines.append(f"    info={_table_info(t)!r},")
        lines.append(")")
        lines += [_render_ordered_index(t, i) for i in t.indexes if not i.plain]
    return "\n".join(lines) + "\n"


def _render_ordered_index(t: SnapshotTable, i: SnapshotIndex) -> str:
    """The source of one index with DESC columns, NULLS FIRST columns or a WHERE condition."""
    index_name = i.name or _index_name(t.name, i.columns, "index")
    cols = []
    for c in i.columns:
        order = "desc" if c in i.desc else "asc"
        nulls = "nulls_first" if c in i.nullsFirst else "nulls_last"
        cols.append(f"{t.identifier}.c[{c!r}].{order}().{nulls}()")
    where = f", postgresql_where=sa.text({i.where!r})" if i.where is not None else ""
    return f"sa.Index({index_name!r}, {', '.join(cols)}, unique={i.unique}{where})"


def generate_tables_py(snapshot: str | Path | Mapping[str, Any], out_path: str | Path) -> Path:
    """Write the generated ``tables.py`` for a snapshot (a file path or a parsed mapping)."""
    out = Path(out_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(render_tables_py(read_snapshot(snapshot)), encoding="utf-8")
    return out
