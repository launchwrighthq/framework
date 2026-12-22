"""The SQLAlchemy tables of ``tables.py`` agree with the Drizzle tables of ``ts/src/schema.mts``.

``fixtures/schema/snapshot.json`` is the db module snapshot of the Drizzle tables. A TS test
checks that the Drizzle tables give this snapshot, so the two tests together tie both sides.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import sqlalchemy as sa
from launchwright.gpu import gpu_tables
from sqlalchemy.dialects import postgresql

SNAPSHOT = Path(__file__).resolve().parents[3] / "fixtures" / "schema" / "snapshot.json"


def _snapshot() -> dict[str, dict[str, Any]]:
    data = json.loads(SNAPSHOT.read_text(encoding="utf-8"))
    return {t["name"]: t for t in data["tables"]}


def _type(column: sa.Column[Any]) -> str:
    return str(column.type.compile(dialect=postgresql.dialect())).lower()


def _default(column: sa.Column[Any]) -> str | None:
    default = column.server_default
    if default is None:
        return None
    arg = getattr(default, "arg", None)
    if isinstance(arg, str):
        return arg
    assert isinstance(arg, sa.ClauseElement)
    return str(arg.compile(dialect=postgresql.dialect())).lower()


def _python_side(table: sa.Table) -> dict[str, Any]:
    keys = [c.name for c in table.primary_key.columns]
    return {
        # Drizzle puts a key of several columns on the table and a key of one on its column.
        "primaryKey": keys if len(keys) > 1 else [],
        "columns": [
            {
                "name": c.name,
                "type": _type(c),
                "notNull": not c.nullable,
                "primaryKey": keys == [c.name],
                "default": _default(c),
            }
            for c in table.columns
        ],
        "indexes": sorted(
            (i.name, [c.name for c in i.columns], bool(i.unique)) for i in table.indexes
        ),
    }


def _drizzle_side(entry: dict[str, Any]) -> dict[str, Any]:
    name = entry["name"]
    return {
        "primaryKey": entry["primaryKey"],
        "columns": [
            {
                "name": c["name"],
                "type": c["type"],
                "notNull": c["notNull"],
                "primaryKey": c["primaryKey"],
                "default": c["default"],
            }
            for c in entry["columns"]
        ],
        # drizzle-kit names an unnamed index <table>_<columns>_index.
        "indexes": sorted(
            (i["name"] or f"{name}_{'_'.join(i['columns'])}_index", i["columns"], i["unique"])
            for i in entry["indexes"]
        ),
    }


def test_snapshot_names_every_table() -> None:
    assert sorted(_snapshot()) == sorted(gpu_tables().metadata.tables)


def test_names_each_table_and_the_strike_index_by_the_given_names() -> None:
    names = ["a_events", "a_hosts", "a_ledger", "a_state", "a_strikes"]
    tables = gpu_tables(
        "a_hosts", "a_ledger", "a_strikes", fleet_state="a_state", limit_events="a_events"
    )
    assert sorted(tables.metadata.tables) == names
    assert [i.name for i in tables.strikes.indexes] == ["a_strikes_provider_machine_index"]


def test_sqlalchemy_tables_match_the_drizzle_snapshot() -> None:
    snapshot = _snapshot()
    tables = gpu_tables()
    for table in tables.metadata.tables.values():
        assert _python_side(table) == _drizzle_side(snapshot[table.name]), table.name


def test_a_type_change_on_one_side_fails_the_check() -> None:
    snapshot = _snapshot()
    table = gpu_tables().ledger
    entry = json.loads(json.dumps(snapshot[table.name]))
    for c in entry["columns"]:
        if c["name"] == "seconds":
            c["type"] = "real"
    assert _python_side(table) != _drizzle_side(entry)
