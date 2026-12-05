import json
from collections.abc import Iterator
from typing import Any

import psycopg
import pytest
from launchwright.secrets import ResealColumn, ResealTable, SealedBox, reseal
from launchwright.secrets.services.reseal_store import PostgresResealStore
from psycopg.types.json import Jsonb

from ...support.reseal_store import (
    INDEX_KEY,
    KEY,
    KEY_2,
    account_context,
    legacy,
    open_legacy,
)

BOX = SealedBox(None, INDEX_KEY, keys={"k1": KEY, "k2": KEY_2}, current="k2", derive_key="k1")
PLAN = [ResealColumn("reseal_accounts", "password_sealed", open_legacy, account_context)]
VALUES = [legacy("pass-one"), legacy("pass-two"), None]


@pytest.fixture
def accounts(db_url: str) -> Iterator[str]:
    with psycopg.connect(db_url) as conn:
        conn.execute("create table reseal_accounts (id integer primary key, password_sealed text)")
        for i, value in enumerate(VALUES, start=1):
            conn.execute("insert into reseal_accounts values (%s, %s)", (i, value))
    yield db_url
    with psycopg.connect(db_url) as conn:
        conn.execute("drop table reseal_accounts")


def _values(url: str) -> list[Any]:
    with psycopg.connect(url) as conn:
        rows = conn.execute("select password_sealed from reseal_accounts order by id").fetchall()
    return [row[0] for row in rows]


def test_reseals_every_value_in_postgres(accounts: str) -> None:
    report = reseal(PLAN, BOX, PostgresResealStore(accounts))
    assert report.failure is None
    first, second, empty = _values(accounts)
    assert BOX.open(first, "account:1") == "pass-one"
    assert BOX.open(second, "account:2") == "pass-two"
    assert empty is None


def test_skips_every_row_on_a_second_run_in_postgres(accounts: str) -> None:
    reseal(PLAN, BOX, PostgresResealStore(accounts))
    after_first = _values(accounts)
    report = reseal(PLAN, BOX, PostgresResealStore(accounts))
    assert [(c.read, c.sealed, c.skipped) for c in report.columns] == [(3, 0, 3)]
    assert _values(accounts) == after_first


def test_rolls_back_the_table_at_a_corrupt_value(accounts: str) -> None:
    with psycopg.connect(accounts) as conn:
        conn.execute("update reseal_accounts set password_sealed = 'broken' where id = 2")
    before = _values(accounts)
    report = reseal(PLAN, BOX, PostgresResealStore(accounts))
    assert report.failure is not None
    assert report.failure.context["row"] == "2"
    assert _values(accounts) == before


def test_writes_nothing_on_a_dry_run_in_postgres(accounts: str) -> None:
    report = reseal(PLAN, BOX, PostgresResealStore(accounts), dry_run=True)
    assert [c.sealed for c in report.columns] == [2]
    assert _values(accounts) == VALUES


@pytest.fixture
def schema_accounts(db_url: str) -> Iterator[str]:
    with psycopg.connect(db_url) as conn:
        conn.execute("create schema reseal_app")
        conn.execute("create table reseal_app.reseal_accounts (id integer, password_sealed text)")
        conn.execute("insert into reseal_app.reseal_accounts values (1, %s)", (VALUES[0],))
    yield db_url
    with psycopg.connect(db_url) as conn:
        conn.execute("drop schema reseal_app cascade")


def test_reads_the_table_in_the_schema_of_the_db_section(schema_accounts: str) -> None:
    url = schema_accounts.replace("postgresql://", "postgresql+psycopg://", 1)
    report = reseal(PLAN, BOX, PostgresResealStore(url, "reseal_app"))
    assert [c.sealed for c in report.columns] == [1]


def test_reports_a_database_error_without_a_value(db_url: str) -> None:
    plan = [ResealColumn("no_such_table", "c", open_legacy, account_context)]
    report = reseal(plan, BOX, PostgresResealStore(db_url))
    failure = report.failure
    assert failure is not None
    assert (failure.code, failure.context, report.columns[0].rolled_back) == (
        "secrets.reseal.db",
        {"table": "no_such_table"},
        True,
    )


@pytest.fixture
def documents(db_url: str) -> Iterator[str]:
    with psycopg.connect(db_url) as conn:
        conn.execute(
            "create table reseal_documents (tenant text, id integer, doc jsonb, note text,"
            " primary key (tenant, id))"
        )
        for tenant in ("a", "b"):
            doc = {"smtp": {"password": legacy(f"mail-{tenant}"), "host": "h"}, "theme": "dark"}
            conn.execute(
                "insert into reseal_documents values (%s, 1, %s, 'n')",
                (tenant, Jsonb(doc)),
            )
    yield db_url
    with psycopg.connect(db_url) as conn:
        conn.execute("drop table reseal_documents")


def _tenant_context(row: Any) -> str:
    return f"doc:{row['tenant']}:{row['id']}"


SMTP = ResealColumn(
    "reseal_documents",
    "doc",
    open_legacy,
    _tenant_context,
    id=("tenant", "id"),
    json_path=("smtp", "password"),
    needs=(),
)


def _documents(url: str) -> list[Any]:
    with psycopg.connect(url) as conn:
        rows = conn.execute("select doc from reseal_documents order by tenant").fetchall()
    return [row[0] for row in rows]


def test_reseals_a_json_path_of_a_composite_id_row_and_keeps_the_document(
    documents: str,
) -> None:
    report = reseal([SMTP], BOX, PostgresResealStore(documents))
    assert report.failure is None
    first, second = _documents(documents)
    assert BOX.open(first["smtp"]["password"], "doc:a:1") == "mail-a"
    assert BOX.open(second["smtp"]["password"], "doc:b:1") == "mail-b"
    assert (first["smtp"]["host"], first["theme"]) == ("h", "dark")


@pytest.fixture
def read_only_documents(documents: str) -> Iterator[str]:
    with psycopg.connect(documents) as conn:
        conn.execute(
            "create function reseal_refuse() returns trigger language plpgsql as"
            " $$ begin raise exception 'reseal_documents is read-only'; end $$"
        )
        conn.execute(
            "create trigger reseal_refuse before update on reseal_documents"
            " for each row execute function reseal_refuse()"
        )
    yield documents
    with psycopg.connect(documents) as conn:
        conn.execute("drop trigger reseal_refuse on reseal_documents")
        conn.execute("drop function reseal_refuse()")


def test_runs_setup_and_teardown_sql_around_the_table(read_only_documents: str) -> None:
    table = ResealTable(
        "reseal_documents",
        setup=("alter table reseal_documents disable trigger reseal_refuse",),
        teardown=("alter table reseal_documents enable trigger reseal_refuse",),
    )
    report = reseal([SMTP, table], BOX, PostgresResealStore(read_only_documents))
    assert report.failure is None
    with psycopg.connect(read_only_documents) as conn:
        enabled = conn.execute(
            "select tgenabled from pg_trigger where tgname = 'reseal_refuse'"
        ).fetchone()
    assert enabled == ("O",)
    assert BOX.open(_documents(read_only_documents)[0]["smtp"]["password"], "doc:a:1") == "mail-a"


def test_rolls_back_the_table_when_the_trigger_refuses_without_setup(
    read_only_documents: str,
) -> None:
    report = reseal([SMTP], BOX, PostgresResealStore(read_only_documents))
    assert report.failure is not None
    assert report.failure.code == "secrets.reseal.db"


def test_reads_only_the_needed_columns_in_batches(documents: str) -> None:
    store = PostgresResealStore(documents, batch_size=1)
    with store.transaction("reseal_documents", commit=False) as rows:
        batches = list(rows.batches(["tenant", "id", "note"]))
    assert batches == [
        [{"tenant": "a", "id": 1, "note": "n"}],
        [{"tenant": "b", "id": 1, "note": "n"}],
    ]


def test_fetches_the_batch_size_that_the_run_passes(documents: str) -> None:
    store = PostgresResealStore(documents)
    with store.transaction("reseal_documents", commit=False) as rows:
        batches = list(rows.batches(["tenant"], 1))
    assert batches == [[{"tenant": "a"}], [{"tenant": "b"}]]


@pytest.fixture(params=["json", "jsonb"])
def typed_documents(db_url: str, request: pytest.FixtureRequest) -> Iterator[tuple[str, str]]:
    kind = request.param
    doc = {"smtp": {"password": legacy("mail-a"), "host": "h"}, "theme": "dark", "n": 1}
    with psycopg.connect(db_url) as conn:
        conn.execute(f"create table reseal_typed (id integer primary key, doc {kind})")
        conn.execute("insert into reseal_typed values (1, %s)", (json.dumps(doc),))
    yield db_url, kind
    with psycopg.connect(db_url) as conn:
        conn.execute("drop table reseal_typed")


TYPED = ResealColumn(
    "reseal_typed", "doc", open_legacy, account_context, json_path=("smtp", "password"), needs=()
)


def test_reseals_a_json_path_and_keeps_the_column_type_and_the_document(
    typed_documents: tuple[str, str],
) -> None:
    url, kind = typed_documents
    report = reseal([TYPED], BOX, PostgresResealStore(url))
    assert report.failure is None
    with psycopg.connect(url) as conn:
        row = conn.execute(
            "select doc::text, pg_typeof(doc)::text, doc::jsonb::text from reseal_typed"
        ).fetchone()
    assert row is not None
    text, stored_kind, jsonb_text = row
    doc = json.loads(text)
    assert (stored_kind, text) == (kind, jsonb_text)
    assert BOX.open(doc["smtp"]["password"], "account:1") == "mail-a"
    assert {**doc, "smtp": {**doc["smtp"], "password": None}} == {
        "smtp": {"password": None, "host": "h"},
        "theme": "dark",
        "n": 1,
    }
