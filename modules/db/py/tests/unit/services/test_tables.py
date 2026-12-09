import importlib.util
import json
import uuid
from pathlib import Path
from typing import Any

import pytest
import sqlalchemy as sa
from launchwright.db import generate_tables_py, load_tables, read_snapshot, utc_now, uuidv7
from launchwright.db.services import runtime
from launchwright.kernel import LaunchwrightError
from sqlalchemy.dialects import postgresql
from sqlalchemy.schema import CreateIndex, CreateTable

# The snapshot that the TS test checks against the merged fixture tables.
SNAPSHOT = Path(__file__).parents[4] / "fixtures" / "schema" / "snapshot.json"


def describe(table: sa.Table) -> dict[str, Any]:
    """The parts of a table that the two loaders must agree on."""
    return {
        "name": table.name,
        "ddl": str(CreateTable(table).compile(dialect=postgresql.dialect())).strip(),
        "indexes": sorted(
            (i.name or "", [c.name for c in i.columns], i.unique) for i in table.indexes
        ),
    }


def test_load_tables_keys_by_identifier_with_physical_names() -> None:
    tables = load_tables(SNAPSHOT)
    assert sorted(tables) == ["app_articles", "app_countries", "auth_sessions", "auth_users"]
    users = tables["auth_users"]
    assert users.name == "auth_users"
    assert [c.name for c in users.columns] == [
        "id",
        "tenant_id",
        "email",
        "display_name",
        "locale",
        "created_at",
        "updated_at",
        "pro_until",
        "credits",
    ]
    assert users.c.id.primary_key
    assert users.c.email.nullable is True
    assert users.c.display_name.nullable is False
    assert users.c.pro_until.nullable is True
    assert str(users.c.credits.server_default.arg) == "0"  # type: ignore[union-attr]
    articles = tables["app_articles"]
    assert articles.name == "articles"
    fk = next(iter(articles.foreign_keys))
    assert fk.column.table is users
    assert fk.constraint.name == "articles_owner_id_auth_users_id_fk"
    assert isinstance(tables["auth_sessions"].c.place.type, postgresql.JSONB)
    assert isinstance(tables["auth_sessions"].c.token_hash.type, sa.LargeBinary)
    assert [i.name for i in users.indexes] == ["auth_users_tenant_id_index"]


def test_unique_column_is_a_named_constraint() -> None:
    users = load_tables(SNAPSHOT)["auth_users"]
    names = {c.name for c in users.constraints if isinstance(c, sa.UniqueConstraint)}
    assert names == {"auth_users_email_unique"}


def test_generated_tables_py_matches_load_tables(tmp_path: Path) -> None:
    out = generate_tables_py(SNAPSHOT, tmp_path / "tables.py")
    spec = importlib.util.spec_from_file_location("generated_tables", out)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    loaded = load_tables(SNAPSHOT)
    assert sorted(module.__all__) == sorted(["metadata", *loaded])
    for identifier, table in loaded.items():
        assert describe(getattr(module, identifier)) == describe(table)


def test_generate_accepts_a_parsed_snapshot(tmp_path: Path) -> None:
    data = json.loads(SNAPSHOT.read_text())
    data["tables"][0]["name"] = "entries"
    text = generate_tables_py(data, tmp_path / "t.py").read_text()
    assert "app_articles = sa.Table(\n    'entries'," in text


def load_module(path: Path, name: str) -> Any:
    spec = importlib.util.spec_from_file_location(name, path)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_generates_fixture_tables_with_no_null_type(tmp_path: Path) -> None:
    text = generate_tables_py(SNAPSHOT, tmp_path / "tables.py").read_text()
    assert "NullType" not in text
    module = load_module(tmp_path / "tables.py", "generated_no_null")
    for table in module.metadata.tables.values():
        assert not [c.name for c in table.columns if isinstance(c.type, sa.types.NullType)]


def test_fails_an_unknown_type_with_its_table_and_column(tmp_path: Path) -> None:
    data = json.loads(SNAPSHOT.read_text())
    data["tables"][1]["columns"][1]["type"] = "vector(3)"
    table = data["tables"][1]["name"]
    column = data["tables"][1]["columns"][1]["name"]
    expected = {"table": table, "column": column, "type": "vector(3)"}
    with pytest.raises(LaunchwrightError) as loading:
        load_tables_of(data, tmp_path)
    assert (loading.value.code, loading.value.context) == ("db.type.unknown", expected)
    with pytest.raises(LaunchwrightError) as generating:
        generate_tables_py(data, tmp_path / "t.py")
    assert (generating.value.code, generating.value.context) == ("db.type.unknown", expected)
    assert not (tmp_path / "t.py").exists()


def load_tables_of(data: dict[str, Any], folder: Path) -> dict[str, sa.Table]:
    path = folder / "s.json"
    path.write_text(json.dumps(data))
    return load_tables(path)


def test_generates_arrays_and_enums_that_match_load_tables(tmp_path: Path) -> None:
    data = json.loads(SNAPSHOT.read_text())
    data["enums"] = {"mood": ["calm", "loud"]}
    countries = next(t for t in data["tables"] if t["identifier"] == "app_countries")
    extra = {"key": "", "notNull": False, "primaryKey": False, "unique": False, "default": None}
    countries["columns"] += [
        {**extra, "key": "tags", "name": "tags", "type": "text[]"},
        {**extra, "key": "mood", "name": "mood", "type": "mood"},
        {**extra, "key": "moods", "name": "moods", "type": "mood[]"},
    ]
    loaded = load_tables_of(data, tmp_path)["app_countries"]
    module = load_module(generate_tables_py(data, tmp_path / "tables.py"), "generated_enums")
    assert describe(module.app_countries) == describe(loaded)
    ddl = describe(loaded)["ddl"]
    assert "tags TEXT[]" in ddl
    assert "mood mood" in ddl
    assert "moods mood[]" in ddl


def test_gives_an_identity_column_its_identity(tmp_path: Path) -> None:
    data = json.loads(SNAPSHOT.read_text())
    countries = next(t for t in data["tables"] if t["identifier"] == "app_countries")
    extra = {"notNull": True, "primaryKey": False, "unique": False, "default": None}
    countries["columns"] += [
        {**extra, "key": "rank", "name": "rank", "type": "integer", "identity": {"always": True}},
        {
            **extra,
            "key": "position",
            "name": "position",
            "type": "bigint",
            "identity": {"always": False},
        },
    ]
    loaded = load_tables_of(data, tmp_path)["app_countries"]
    text = generate_tables_py(data, tmp_path / "tables.py").read_text()
    assert "sa.Column('rank', sa.Integer(), sa.Identity(always=True), nullable=False)," in text
    assert (
        "sa.Column('position', sa.BigInteger(), sa.Identity(always=False), nullable=False),"
        in text
    )
    module = load_module(tmp_path / "tables.py", "generated_identity")
    assert describe(module.app_countries) == describe(loaded)
    ddl = describe(loaded)["ddl"]
    assert "rank INTEGER GENERATED ALWAYS AS IDENTITY" in ddl
    assert "position BIGINT GENERATED BY DEFAULT AS IDENTITY" in ddl
    assert [c.name for c in loaded.columns if c.identity is not None] == ["rank", "position"]


def test_fails_a_snapshot_with_another_version(tmp_path: Path) -> None:
    bad = tmp_path / "bad.json"
    bad.write_text('{"version": 2, "dialect": "postgresql", "tables": []}')
    with pytest.raises(LaunchwrightError) as caught:
        read_snapshot(bad)
    assert caught.value.code == "db.snapshot.invalid"


def test_partial_and_descending_indexes(tmp_path: Path) -> None:
    data = json.loads(SNAPSHOT.read_text())
    countries = next(t for t in data["tables"] if t["identifier"] == "app_countries")
    column = countries["columns"][1]["name"]
    countries["indexes"].append(
        {
            "name": "countries_named",
            "columns": [column],
            "unique": True,
            "desc": [column],
            "nullsFirst": [column],
            "where": f'"{column}" is not null',
        }
    )
    path = tmp_path / "s.json"
    path.write_text(json.dumps(data))
    table = load_tables(path)["app_countries"]
    index = next(i for i in table.indexes if i.name == "countries_named")
    ddl = str(CreateIndex(index).compile(dialect=postgresql.dialect()))
    assert ddl == (
        f"CREATE UNIQUE INDEX countries_named ON {table.name} "
        f'({column} DESC NULLS FIRST) WHERE "{column}" is not null'
    )
    out = generate_tables_py(path, tmp_path / "tables.py")
    spec = importlib.util.spec_from_file_location("generated_partial", out)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    generated = next(i for i in module.app_countries.indexes if i.name == "countries_named")
    assert str(CreateIndex(generated).compile(dialect=postgresql.dialect())) == ddl


def named_snapshot() -> dict[str, Any]:
    """The fixture snapshot with a named foreign key and a check on ``articles``."""
    data = json.loads(SNAPSHOT.read_text())
    articles = next(t for t in data["tables"] if t["identifier"] == "app_articles")
    articles["foreignKeys"][0]["name"] = "articles_owner_fk"
    articles["checks"] = [{"name": "articles_name_set", "expression": "length(name) > 0"}]
    return data


def test_keeps_the_foreign_key_name_and_the_checks_of_the_snapshot(tmp_path: Path) -> None:
    articles = load_tables_of(named_snapshot(), tmp_path)["app_articles"]
    ddl = describe(articles)["ddl"]
    assert "CONSTRAINT articles_owner_fk FOREIGN KEY" in ddl
    assert "CONSTRAINT articles_name_set CHECK (length(name) > 0)" in ddl


def test_generates_the_foreign_key_name_and_the_checks_of_the_snapshot(tmp_path: Path) -> None:
    data = named_snapshot()
    loaded = load_tables_of(data, tmp_path)["app_articles"]
    module = load_module(generate_tables_py(data, tmp_path / "tables.py"), "generated_named")
    assert describe(module.app_articles) == describe(loaded)


def test_marks_the_generated_file_free_of_the_line_length_rule(tmp_path: Path) -> None:
    text = generate_tables_py(SNAPSHOT, tmp_path / "tables.py").read_text()
    assert text.splitlines()[0] == "# ruff: noqa: E501, RUF022"


def runtime_parts(table: sa.Table) -> dict[str, tuple[str | None, bool | None]]:
    """The name of the runtime default function and the ``none_as_null`` flag of each column.

    SQLAlchemy wraps a default function, so the name stands for the function.
    """
    return {
        c.name: (
            getattr(getattr(c.default, "arg", None), "__name__", None),
            getattr(c.type, "none_as_null", None),
        )
        for c in table.columns
    }


def test_gives_runtime_defaults_and_sql_null_json_from_the_snapshot(tmp_path: Path) -> None:
    tables = load_tables(SNAPSHOT)
    sessions, users = tables["auth_sessions"], tables["auth_users"]
    assert runtime_parts(sessions)["place"][1] is True
    assert runtime_parts(users)["id"][0] == uuidv7.__name__
    assert runtime_parts(users)["created_at"][0] is None
    module = load_module(generate_tables_py(SNAPSHOT, tmp_path / "tables.py"), "generated_rt")
    assert runtime_parts(module.auth_sessions) == runtime_parts(sessions)
    assert runtime_parts(module.auth_users) == runtime_parts(users)
    assert "from launchwright.db import uuidv7\n" in (tmp_path / "tables.py").read_text()


def test_renders_a_now_default_and_a_json_null_column(tmp_path: Path) -> None:
    data = json.loads(SNAPSHOT.read_text())
    columns = data["tables"][0]["columns"]
    columns[-1]["runtimeDefault"] = "now"
    columns.append({**columns[0], "key": "doc", "name": "doc", "type": "json", "primaryKey": False})
    columns[-1].pop("runtimeDefault")
    columns[-1]["default"] = None
    text = generate_tables_py(data, tmp_path / "tables.py").read_text()
    assert "from launchwright.db import utc_now, uuidv7\n" in text
    module = load_module(tmp_path / "tables.py", "generated_now")
    table = module.app_articles
    parts = runtime_parts(table)
    assert parts[columns[-2]["name"]][0] == utc_now.__name__
    assert parts["doc"] == (None, False)


def default_of(table: sa.Table, column: str) -> Any:
    """One value of the runtime default of ``column``. SQLAlchemy calls it with a context."""
    default = table.c[column].default
    assert isinstance(default, sa.ColumnDefault)
    return default.arg(None)


def test_renders_a_uuid4_default_and_a_json_literal_default_per_row(tmp_path: Path) -> None:
    data = json.loads(SNAPSHOT.read_text())
    columns = data["tables"][0]["columns"]
    extra = {"notNull": True, "primaryKey": False, "unique": False, "default": None}
    literals = {"tags": [], "settings": {"retries": 3, "on": True, "note": None, "hosts": ["a"]}}
    columns.append({**extra, "key": "token", "name": "token", "type": "text"})
    columns[-1]["runtimeDefault"] = "uuid4"
    for name, literal in literals.items():
        columns.append({**extra, "key": name, "name": name, "type": "jsonb"})
        columns[-1]["runtimeDefault"] = {"literal": literal}
    path = generate_tables_py(data, tmp_path / "tables.py")
    text = path.read_text()
    assert "from launchwright.db import json_default, uuid4, uuidv7\n" in text
    assert "default=json_default([])" in text
    generated = load_module(path, "generated_literal").app_articles
    for table in (generated, load_tables_of(data, tmp_path)["app_articles"]):
        assert uuid.UUID(default_of(table, "token")).version == 4
        assert default_of(table, "token") != default_of(table, "token")
        for name, literal in literals.items():
            first = default_of(table, name)
            assert first == literal
            assert first is not default_of(table, name)
        default_of(table, "settings")["hosts"].append("b")
        assert default_of(table, "settings") == literals["settings"]


class FixedClock:
    def timestamp(self) -> float:
        return 1_700_000_000.25


def test_renders_a_unix_seconds_default_and_an_sql_null_json_column(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(runtime, "_CLOCK", FixedClock())
    data = json.loads(SNAPSHOT.read_text())
    columns = data["tables"][0]["columns"]
    extra = {"primaryKey": False, "unique": False, "default": None}
    columns.append({**extra, "key": "seenAt", "name": "seen_at", "type": "double precision"})
    columns[-1].update(notNull=True, runtimeDefault="unixSeconds")
    columns.append({**extra, "key": "doc", "name": "doc", "type": "json", "notNull": False})
    columns[-1]["nullAs"] = "sql"
    path = generate_tables_py(data, tmp_path / "tables.py")
    text = path.read_text()
    assert "from launchwright.db import unix_seconds, uuidv7\n" in text
    assert "sa.Column('seen_at', sa.Double(), nullable=False, default=unix_seconds)" in text
    assert "sa.Column('doc', sa.JSON(none_as_null=True), nullable=True)" in text
    generated = load_module(path, "generated_unix").app_articles
    for table in (generated, load_tables_of(data, tmp_path)["app_articles"]):
        assert default_of(table, "seen_at") == 1_700_000_000.25
        assert isinstance(table.c["doc"].type, sa.JSON)
        assert not isinstance(table.c["doc"].type, postgresql.JSONB)
        assert table.c["doc"].type.none_as_null is True


def test_refuses_a_runtime_default_that_the_format_does_not_name(tmp_path: Path) -> None:
    failed = []
    for bad in ("uuid1", {"value": []}, {"literal": [], "more": 1}):
        data = json.loads(SNAPSHOT.read_text())
        data["tables"][0]["columns"][0]["runtimeDefault"] = bad
        try:
            generate_tables_py(data, tmp_path / "tables.py")
        except LaunchwrightError as error:
            failed.append(error.code)
    assert failed == ["db.snapshot.invalid"] * 3


def test_refuses_sql_null_on_a_column_that_is_not_json(tmp_path: Path) -> None:
    data = json.loads(SNAPSHOT.read_text())
    data["tables"][0]["columns"][1]["nullAs"] = "sql"
    with pytest.raises(LaunchwrightError) as caught:
        generate_tables_py(data, tmp_path / "tables.py")
    assert caught.value.code == "db.snapshot.invalid"
