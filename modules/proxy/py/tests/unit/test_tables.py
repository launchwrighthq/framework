"""The SQLAlchemy tables of ``tables.py`` agree with the Drizzle tables of ``ts/src/schema.mts``.

``fixtures/schema/pool-snapshot.json`` is the db module snapshot of the Drizzle tables. A TS test
checks that the Drizzle tables give this snapshot, so the two tests together tie both sides.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import sqlalchemy as sa
from launchwright.db.services.column_types import column_type
from launchwright.proxy import proxy_tables, tables_from_settings

SNAPSHOT = Path(__file__).resolve().parents[3] / "fixtures" / "schema" / "pool-snapshot.json"


def _snapshot() -> dict[str, dict[str, Any]]:
    data = json.loads(SNAPSHOT.read_text(encoding="utf-8"))
    return {t["name"]: t for t in data["tables"]}


def _default(column: sa.Column[Any]) -> str | None:
    default = column.server_default
    return None if default is None else str(getattr(default, "arg", default))


def _type(column: sa.Column[Any]) -> str:
    kind = type(column.type).__name__
    timezone = getattr(column.type, "timezone", False)
    return f"{kind}{'(tz)' if timezone else ''}"


def _index(i: sa.Index) -> tuple[str, list[str], bool, list[str], str | None]:
    names: list[str] = []
    desc: list[str] = []
    for e in i.expressions:
        if isinstance(e, sa.UnaryExpression):
            column = e.element
            assert isinstance(column, sa.Column)
            desc.append(column.name)
            names.append(column.name)
        else:
            assert isinstance(e, sa.Column)
            names.append(e.name)
    where = i.dialect_options["postgresql"]["where"]
    return (str(i.name), names, bool(i.unique), desc, None if where is None else str(where))


def _python_side(table: sa.Table) -> dict[str, Any]:
    pk = [c.name for c in table.primary_key.columns]
    return {
        "columns": [
            (c.name, _type(c), not c.nullable, c.primary_key and len(pk) == 1, _default(c))
            for c in table.columns
        ],
        "primaryKey": pk if len(pk) > 1 else [],
        "indexes": sorted(_index(i) for i in table.indexes),
        "foreignKeys": sorted(
            (fk.parent.name, fk.column.table.name, fk.column.name) for fk in table.foreign_keys
        ),
    }


def _drizzle_side(entry: dict[str, Any]) -> dict[str, Any]:
    name = entry["name"]

    def kind(column: str, sql_type: str) -> str:
        spec = column_type(name, column, sql_type)
        return spec.name.split(".")[-1] + ("(tz)" if spec.kwargs.get("timezone") else "")

    return {
        "columns": [
            (c["name"], kind(c["name"], c["type"]), c["notNull"], c["primaryKey"], c["default"])
            for c in entry["columns"]
        ],
        "primaryKey": entry["primaryKey"],
        # drizzle-kit names an unnamed index <table>_<columns>_index.
        "indexes": sorted(
            (
                i["name"] or f"{name}_{'_'.join(i['columns'])}_index",
                i["columns"],
                i["unique"],
                i.get("desc", []),
                i.get("where"),
            )
            for i in entry["indexes"]
        ),
        "foreignKeys": sorted(
            (col, fk["table"], ref)
            for fk in entry["foreignKeys"]
            for col, ref in zip(fk["columns"], fk["foreignColumns"], strict=True)
        ),
    }


def test_snapshot_names_the_three_pool_tables() -> None:
    assert sorted(_snapshot()) == ["proxy_assignments", "proxy_bans", "proxy_exits"]


def test_sqlalchemy_tables_match_the_drizzle_snapshot() -> None:
    snapshot = _snapshot()
    t = proxy_tables()
    for table in (t.exits, t.assignments, t.bans):
        assert _python_side(table) == _drizzle_side(snapshot[table.name]), table.name


def test_a_type_change_on_one_side_fails_the_check() -> None:
    entry = json.loads(json.dumps(_snapshot()["proxy_exits"]))
    for c in entry["columns"]:
        if c["name"] == "port":
            c["type"] = "bigint"
    assert _python_side(proxy_tables().exits) != _drizzle_side(entry)


def test_takes_the_physical_names_of_the_table_map() -> None:
    t = tables_from_settings({"tables": {"proxy": {"exits": "proxies"}}})
    assert (t.exits.name, t.assignments.name, t.bans.name) == (
        "proxies",
        "proxy_assignments",
        "proxy_bans",
    )
    assert [fk.target_fullname for fk in t.bans.foreign_keys] == ["proxies.id"]
