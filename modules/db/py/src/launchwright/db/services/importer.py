"""Describe a SQLAlchemy ``MetaData`` for ``lw db import --from-sqlalchemy``.

The shape is the input of the TS writer. The format is in ``modules/db/README.md``. An object
that a ``table()`` file cannot carry goes to ``unsupported``.
"""

from __future__ import annotations

import re
from collections.abc import Iterable
from typing import Any

import sqlalchemy as sa
from launchwright.kernel import LaunchwrightError
from sqlalchemy.exc import CompileError
from sqlalchemy.sql.compiler import DDLCompiler

_DIALECT = sa.make_url("postgresql+psycopg://").get_dialect()()
_SERIAL = {"integer": "serial", "bigint": "bigserial", "smallint": "smallserial"}
_RENAMES = {
    "float": "double precision",
    "timestamp without time zone": "timestamp",
    "time without time zone": "time",
}
_FLOAT = re.compile(r"^float\((\d+)\)$")
_NAMEDATALEN = 64

Doc = dict[str, Any]


def _clip(text: str, size: int) -> str:
    """The first ``size`` bytes of ``text``, cut back to a whole UTF-8 character."""
    return text.encode()[:size].decode(errors="ignore")


def postgres_name(table: str, columns: str | None, label: str) -> str:
    """The name that Postgres gives an unnamed constraint (``makeObjectName``).

    The name keeps ``NAMEDATALEN - 1`` (63) bytes at most: the longer of the table part and
    the column part loses one byte at a time until both fit beside the label.
    """
    n1, n2 = len(table.encode()), len(columns.encode()) if columns else 0
    room = _NAMEDATALEN - 1 - len(label) - 1 - (1 if columns else 0)
    while n1 + n2 > room:
        if n1 > n2:
            n1 -= 1
        else:
            n2 -= 1
    parts = [_clip(table, n1), *([_clip(columns, n2)] if columns else []), label]
    return "_".join(parts)


def _generated(table: sa.Table, columns: str | None, label: str, kind: str, out: list[Doc]) -> str:
    """The Postgres name of an unnamed constraint. A shortened name goes to ``out``."""
    name = postgres_name(table.name, columns, label)
    full = "_".join([table.name, *([columns] if columns else []), label])
    if name != full:
        out.append({"kind": kind, "name": name, "full": full, "table": table.name})
    return name


def _ddl() -> DDLCompiler:
    return _DIALECT.ddl_compiler(_DIALECT, sa.schema.CreateSchema("lw"))


def _sql(clause: Any) -> str:
    """SQL text of an expression as DDL writes it: literal values, bare column names."""
    return str(_ddl().sql_compiler.process(clause, include_table=False, literal_binds=True))


def _name(value: object) -> str | None:
    return str(value) if isinstance(value, str) and value else None


def _sql_type(table: sa.Table, column: sa.Column[Any]) -> str:
    try:
        text = str(column.type.compile(dialect=_DIALECT)).lower()
    except CompileError as error:
        raise LaunchwrightError(
            "db.import.type",
            f"Table {table.name}, column {column.name}: the type {column.type!r} has no SQL form.",
            context={"table": table.name, "column": column.name},
        ) from error
    if column is table.autoincrement_column and column.identity is None:
        text = _SERIAL.get(text, text)
    floating = _FLOAT.match(text)
    if floating:
        return "real" if int(floating.group(1)) <= 24 else "double precision"
    return _RENAMES.get(text, text)


def _default(column: sa.Column[Any]) -> str | None:
    if not isinstance(column.server_default, sa.DefaultClause):
        return None
    value = _ddl().get_column_default_string(column)
    return None if value is None else str(value)


def _columns(table: sa.Table) -> list[Doc]:
    return [
        {
            "name": c.name,
            "type": _sql_type(table, c),
            "nullable": bool(c.nullable),
            "default": _default(c),
            "primary_key": bool(c.primary_key),
        }
        for c in table.columns
    ]


def _check_name(
    table: sa.Table, check: sa.CheckConstraint, column: str | None, shortened: list[Doc]
) -> str:
    """The name of a check. An unnamed one gets the name Postgres gives it."""
    return _name(check.name) or _generated(table, column, "check", "check", shortened)


def _checks(table: sa.Table, shortened: list[Doc]) -> list[Doc]:
    found: list[tuple[sa.CheckConstraint, str | None]] = [
        (c, None) for c in table.constraints if isinstance(c, sa.CheckConstraint)
    ]
    for col in table.columns:
        found += [(c, col.name) for c in col.constraints if isinstance(c, sa.CheckConstraint)]
    out = [
        {"name": _check_name(table, c, col, shortened), "sql": _sql(c.sqltext)} for c, col in found
    ]
    return sorted(out, key=lambda d: d["name"])


def _is_set(value: object) -> bool:
    """True for a dialect option that differs from its default (None, False or empty)."""
    if value is None or value is False:
        return False
    return not (isinstance(value, dict | list | tuple) and not value)


def _index_options(index: sa.Index) -> dict[str, Any]:
    """The Postgres dialect options of ``index`` that are set, such as ``where`` and ``using``."""
    return {k: v for k, v in index.dialect_options["postgresql"].items() if _is_set(v)}


def _plain_index(table: sa.Table, index: sa.Index, unsupported: list[Doc]) -> Doc | None:
    name = _name(index.name) or ""
    options = _index_options(index)
    plain = all(isinstance(e, sa.Column) for e in index.expressions)
    if not plain or set(options) - {"where", "using"}:
        unsupported.append({"kind": "index", "name": name, "table": table.name})
        return None
    where = options.get("where")
    return {
        "name": name,
        "columns": [e.name for e in index.expressions if isinstance(e, sa.Column)],
        "unique": bool(index.unique),
        "where": None if where is None else _sql(where),
        "using": options.get("using") or "btree",
        "constraint": False,
    }


def _indexes(table: sa.Table, unsupported: list[Doc], shortened: list[Doc]) -> list[Doc]:
    out = [d for i in table.indexes if (d := _plain_index(table, i, unsupported)) is not None]
    for c in table.constraints:
        if isinstance(c, sa.UniqueConstraint):
            columns = [col.name for col in c.columns]
            name = _name(c.name) or _generated(
                table, "_".join(columns), "key", "unique", shortened
            )
            row = {"name": name, "columns": columns, "unique": True, "where": None}
            out.append({**row, "using": "btree", "constraint": True})
    return sorted(out, key=lambda d: d["name"])


def _foreign_keys(table: sa.Table, shortened: list[Doc]) -> list[Doc]:
    out = []
    for fk in table.foreign_key_constraints:
        columns = [c.name for c in fk.columns]
        targets = [e.target_fullname.rsplit(".", 1) for e in fk.elements]
        out.append(
            {
                "name": _name(fk.name)
                or _generated(table, "_".join(columns), "fkey", "foreign_key", shortened),
                "columns": columns,
                "ref_table": targets[0][0],
                "ref_columns": [t[1] for t in targets],
                "on_delete": fk.ondelete.lower() if fk.ondelete else None,
                "on_update": fk.onupdate.lower() if fk.onupdate else None,
            }
        )
    return sorted(out, key=lambda d: d["name"])


_CARRIED = (
    sa.PrimaryKeyConstraint,
    sa.UniqueConstraint,
    sa.CheckConstraint,
    sa.ForeignKeyConstraint,
)


def _column_objects(table: sa.Table) -> Iterable[Doc]:
    """The column parts with no ``table()`` form: sequences, identities and computed columns."""
    for c in table.columns:
        if isinstance(c.default, sa.Sequence):
            yield {"kind": "sequence", "name": c.default.name, "table": table.name}
        if c.identity is not None:
            yield {"kind": "identity", "name": c.name, "table": table.name}
        if c.computed is not None:
            yield {"kind": "computed", "name": c.name, "table": table.name}


def _other_constraints(table: sa.Table) -> Iterable[Doc]:
    for c in table.constraints:
        if not isinstance(c, _CARRIED):
            kind = type(c).__name__.removesuffix("Constraint").lower() or "constraint"
            yield {"kind": kind, "name": _name(c.name) or "", "table": table.name}


def _enums(tables: list[sa.Table]) -> tuple[list[Doc], list[Doc]]:
    """Each native enum type with its values, and one ``unsupported`` row for each."""
    seen: dict[str, Doc] = {}
    rows: list[Doc] = []
    for table in tables:
        for c in table.columns:
            kind = c.type.item_type if isinstance(c.type, sa.ARRAY) else c.type
            if not isinstance(kind, sa.Enum) or not kind.native_enum or not kind.name:
                continue
            if kind.name not in seen:
                seen[kind.name] = {"name": kind.name, "values": list(kind.enums)}
                rows.append({"kind": "enum", "name": kind.name, "table": table.name})
    return [seen[n] for n in sorted(seen)], rows


_OBJECT = r"(\"[^\"]+\"|[\w.]+)"
_CREATE = r"\bcreate\s+(?:or\s+replace\s+)?"
_DDL_KINDS = tuple(
    (kind, re.compile(pattern + _OBJECT, re.IGNORECASE))
    for kind, pattern in (
        ("trigger", _CREATE + r"(?:constraint\s+)?trigger\s+"),
        ("function", _CREATE + r"(?:function|procedure)\s+"),
        ("grant", r"\bgrant\s+[\w\s,()]+?\s+on\s+(?:(?:table|sequence|schema|function)\s+)?"),
    )
)


def _ddl_text(listener: object) -> str | None:
    """The SQL text of a DDL event listener, or None for a Python function."""
    statement = getattr(listener, "statement", None)
    return statement if isinstance(statement, str) else None


def _ddl_rows(target: sa.MetaData | sa.Table, table: str | None) -> Iterable[Doc]:
    """One row per trigger, function and grant in the DDL listeners of ``target``.

    A listener that holds none of them is a ``ddl`` row, and a Python function a ``listener``
    row, so no listener is left out silently. The listeners of SQLAlchemy itself, such as the
    ``CREATE TYPE`` of an enum, stay out.
    """
    for event in ("before_create", "after_create"):
        for listener in getattr(target.dispatch, event):
            text = _ddl_text(listener)
            function = getattr(listener, "func", listener)
            if text is None and str(getattr(function, "__module__", "")).startswith("sqlalchemy"):
                continue
            if text is None:
                name = getattr(function, "__qualname__", type(listener).__name__)
                yield {"kind": "listener", "name": str(name), "table": table}
                continue
            found = [
                {"kind": kind, "name": m.group(1).strip('"'), "table": table}
                for kind, pattern in _DDL_KINDS
                for m in pattern.finditer(text)
            ]
            yield from found or [{"kind": "ddl", "name": None, "table": table}]


def _table(table: sa.Table, unsupported: list[Doc], shortened: list[Doc]) -> Doc:
    unsupported.extend(_column_objects(table))
    unsupported.extend(_other_constraints(table))
    unsupported.extend(_ddl_rows(table, table.name))
    return {
        "name": table.name,
        "schema": table.schema,
        "columns": _columns(table),
        "checks": _checks(table, shortened),
        "indexes": _indexes(table, unsupported, shortened),
        "foreign_keys": _foreign_keys(table, shortened),
    }


def describe_metadata(metadata: sa.MetaData) -> Doc:
    """The tables of ``metadata``, sorted by schema and name, the objects with no form, and
    the generated constraint names that Postgres shortens to 63 bytes."""
    tables = sorted(metadata.tables.values(), key=lambda t: (t.schema or "", t.name))
    unsupported: list[Doc] = []
    shortened: list[Doc] = []
    described = [_table(t, unsupported, shortened) for t in tables]
    unsupported.extend(_ddl_rows(metadata, None))
    enums, enum_rows = _enums(tables)
    return {
        "tables": described,
        "enums": enums,
        "unsupported": enum_rows + unsupported,
        "shortened": sorted(shortened, key=lambda d: (d["table"], d["kind"], d["name"])),
    }
