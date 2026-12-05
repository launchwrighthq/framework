"""The SQLAlchemy type of each SQL type that a schema snapshot names."""

from __future__ import annotations

import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any

import sqlalchemy as sa
from launchwright.kernel import LaunchwrightError
from sqlalchemy.dialects import postgresql
from sqlalchemy.types import TypeEngine

Enums = Mapping[str, Sequence[str]]
"""An enum type name and its values, in order."""


@dataclass(frozen=True)
class TypeSpec:
    """A SQLAlchemy type as a dotted name and its arguments, so that code and objects agree.

    An argument can be a ``TypeSpec`` itself, such as the item type of an array.
    """

    name: str
    args: tuple[Any, ...] = ()
    kwargs: dict[str, Any] = field(default_factory=dict)

    def build(self) -> TypeEngine[Any]:
        namespace, *path = self.name.split(".")
        target: Any = sa if namespace == "sa" else postgresql
        for attr in path:
            target = getattr(target, attr)
        args = [a.build() if isinstance(a, TypeSpec) else a for a in self.args]
        result: TypeEngine[Any] = target(*args, **self.kwargs)
        return result

    def code(self) -> str:
        parts = [a.code() if isinstance(a, TypeSpec) else repr(a) for a in self.args]
        parts += [f"{k}={v!r}" for k, v in self.kwargs.items()]
        return f"{self.name}({', '.join(parts)})"

    @property
    def uses_postgresql(self) -> bool:
        """True when the type or an item type comes from ``sqlalchemy.dialects.postgresql``."""
        nested = any(isinstance(a, TypeSpec) and a.uses_postgresql for a in self.args)
        return self.name.startswith("postgresql.") or nested


_SIMPLE: dict[str, TypeSpec] = {
    "uuid": TypeSpec("sa.Uuid", kwargs={"as_uuid": False}),
    "text": TypeSpec("sa.Text"),
    "varchar": TypeSpec("sa.String"),
    "character varying": TypeSpec("sa.String"),
    "integer": TypeSpec("sa.Integer"),
    "int": TypeSpec("sa.Integer"),
    "int4": TypeSpec("sa.Integer"),
    "serial": TypeSpec("sa.Integer"),
    "bigint": TypeSpec("sa.BigInteger"),
    "int8": TypeSpec("sa.BigInteger"),
    "bigserial": TypeSpec("sa.BigInteger"),
    "smallint": TypeSpec("sa.SmallInteger"),
    "int2": TypeSpec("sa.SmallInteger"),
    "smallserial": TypeSpec("sa.SmallInteger"),
    "boolean": TypeSpec("sa.Boolean"),
    "bool": TypeSpec("sa.Boolean"),
    "timestamp with time zone": TypeSpec("sa.DateTime", kwargs={"timezone": True}),
    "timestamptz": TypeSpec("sa.DateTime", kwargs={"timezone": True}),
    "timestamp": TypeSpec("sa.DateTime"),
    "timestamp without time zone": TypeSpec("sa.DateTime"),
    "date": TypeSpec("sa.Date"),
    "time": TypeSpec("sa.Time"),
    "interval": TypeSpec("sa.Interval"),
    "jsonb": TypeSpec("postgresql.JSONB"),
    "json": TypeSpec("sa.JSON"),
    "bytea": TypeSpec("sa.LargeBinary"),
    "real": TypeSpec("sa.REAL"),
    "float4": TypeSpec("sa.REAL"),
    "double precision": TypeSpec("sa.Double"),
    "float8": TypeSpec("sa.Double"),
    "numeric": TypeSpec("sa.Numeric"),
}

_SIZED = re.compile(r"^(varchar|character varying|char|character|numeric)\((\d+)(?:,\s*(\d+))?\)$")
_TIMESTAMP = re.compile(r"^timestamp\s*\((\d)\)(?: (with|without) time zone)?$")
_ARRAY = re.compile(r"^(.+?)((?:\[\])+)$")


def _sized(kind: str, size: int, scale: str | None) -> TypeSpec:
    if kind in ("varchar", "character varying"):
        return TypeSpec("sa.String", (size,))
    if kind in ("char", "character"):
        return TypeSpec("sa.CHAR", (size,))
    return TypeSpec("sa.Numeric", (size, int(scale) if scale else 0))


def _scalar(t: str, enums: Enums) -> TypeSpec | None:
    if t in _SIMPLE:
        return _SIMPLE[t]
    if t in enums:
        return TypeSpec("postgresql.ENUM", tuple(enums[t]), {"name": t, "create_type": False})
    sized = _SIZED.match(t)
    if sized:
        return _sized(sized.group(1), int(sized.group(2)), sized.group(3))
    stamp = _TIMESTAMP.match(t)
    if stamp:
        options = {"timezone": stamp.group(2) == "with", "precision": int(stamp.group(1))}
        return TypeSpec("postgresql.TIMESTAMP", kwargs=options)
    return None


def type_spec(sql_type: str, enums: Enums | None = None) -> TypeSpec | None:
    """The SQLAlchemy type of a SQL type, or None for a type with no mapping.

    ``text[]`` is an array of ``text``. A name in ``enums`` is a Postgres enum.
    """
    t = sql_type.strip().lower()
    array = _ARRAY.match(t)
    if array is None:
        return _scalar(t, enums or {})
    item = _scalar(array.group(1).strip(), enums or {})
    if item is None:
        return None
    dimensions = array.group(2).count("[]")
    extra = {"dimensions": dimensions} if dimensions > 1 else {}
    return TypeSpec("postgresql.ARRAY", (item,), extra)


def column_type(table: str, column: str, sql_type: str, enums: Enums | None = None) -> TypeSpec:
    """The type of one column. A SQL type with no mapping raises ``db.type.unknown``."""
    spec = type_spec(sql_type, enums)
    if spec is None:
        raise LaunchwrightError(
            "db.type.unknown",
            f'Table {table}, column {column}: the SQL type "{sql_type}" has no SQLAlchemy type. '
            "Use a mapped type, or declare the enum in the snapshot.",
            context={"table": table, "column": column, "type": sql_type},
        )
    return spec
