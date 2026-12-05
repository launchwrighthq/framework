from typing import Any

import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.secrets import ResealColumn, ResealTable, SealedBox, reseal

from ...support.reseal_store import (
    INDEX_KEY,
    KEY,
    KEY_2,
    MemoryStore,
    account_context,
    legacy,
    open_legacy,
)

BOX = SealedBox(None, INDEX_KEY, keys={"k1": KEY, "k2": KEY_2}, current="k2", derive_key="k1")
PASSWORD = ResealColumn("accounts", "password_sealed", open_legacy, account_context)
TENANT_SMTP = ResealColumn("tenants", "smtp_sealed", open_legacy, lambda row: f"tenant:{row['id']}")


def _accounts() -> list[dict[str, Any]]:
    return [
        {"id": 1, "password_sealed": legacy("pass-one")},
        {"id": 2, "password_sealed": legacy("pass-two")},
        {"id": 3, "password_sealed": None},
    ]


def _store() -> MemoryStore:
    tenants = [{"id": "t1", "smtp_sealed": legacy("smtp-one")}]
    return MemoryStore({"accounts": _accounts(), "tenants": tenants})


def test_reseals_every_value_so_it_opens_under_its_row_context() -> None:
    store = _store()
    report = reseal([PASSWORD, TENANT_SMTP], BOX, store)
    assert report.failure is None
    rows = store.tables["accounts"]
    assert BOX.open(rows[0]["password_sealed"], "account:1") == "pass-one"
    assert BOX.open(rows[1]["password_sealed"], "account:2") == "pass-two"
    assert BOX.open(store.tables["tenants"][0]["smtp_sealed"], "tenant:t1") == "smtp-one"
    assert rows[0]["password_sealed"].startswith("v2.k2.")


def test_reports_rows_read_sealed_and_skipped_per_column() -> None:
    report = reseal([PASSWORD, TENANT_SMTP], BOX, _store())
    counts = [(c.table, c.column, c.read, c.sealed, c.skipped, c.failed) for c in report.columns]
    assert counts == [
        ("accounts", "password_sealed", 3, 2, 1, 0),
        ("tenants", "smtp_sealed", 1, 1, 0, 0),
    ]


def test_skips_every_row_on_a_second_run() -> None:
    store = _store()
    reseal([PASSWORD, TENANT_SMTP], BOX, store)
    after_first = {name: [dict(r) for r in rows] for name, rows in store.tables.items()}
    report = reseal([PASSWORD, TENANT_SMTP], BOX, store)
    assert [(c.sealed, c.skipped) for c in report.columns] == [(0, 3), (0, 1)]
    assert store.tables == after_first


def test_stops_at_a_corrupt_value_and_leaves_its_table_unchanged() -> None:
    store = _store()
    store.tables["accounts"][1]["password_sealed"] = "legacy:not-base64-secret!"
    before = [dict(r) for r in store.tables["accounts"]]
    report = reseal([TENANT_SMTP, PASSWORD], BOX, store)
    assert report.failure is not None
    assert report.failure.code == "secrets.reseal.read"
    assert report.failure.context == {
        "table": "accounts",
        "column": "password_sealed",
        "row": "2",
    }
    assert "not-base64-secret" not in report.failure.message
    assert "pass-one" not in report.failure.message
    assert store.tables["accounts"] == before
    assert store.tables["tenants"][0]["smtp_sealed"].startswith("v2.k2.")
    assert [c.rolled_back for c in report.columns] == [False, True]


def test_stops_the_run_after_the_failed_table() -> None:
    store = _store()
    store.tables["accounts"][0]["password_sealed"] = "garbage"
    report = reseal([PASSWORD, TENANT_SMTP], BOX, store)
    assert store.transactions == ["accounts"]
    assert [c.table for c in report.columns] == ["accounts"]
    assert report.columns[0].failed == 1


def test_dry_run_opens_every_value_and_writes_nothing() -> None:
    store = _store()
    before = {name: [dict(r) for r in rows] for name, rows in store.tables.items()}
    report = reseal([PASSWORD, TENANT_SMTP], BOX, store, dry_run=True)
    assert report.failure is None
    assert [c.sealed for c in report.columns] == [2, 1]
    assert store.tables == before


def test_dry_run_reports_a_value_that_does_not_open() -> None:
    store = _store()
    store.tables["tenants"][0]["smtp_sealed"] = "v1.AAAA"
    report = reseal([PASSWORD, TENANT_SMTP], BOX, store, dry_run=True)
    assert report.failure is not None
    assert report.failure.context["table"] == "tenants"


def test_stops_when_the_row_changed_before_the_write() -> None:
    store = MemoryStore({"accounts": _accounts()}, stale={2})
    report = reseal([PASSWORD], BOX, store)
    assert report.failure is not None
    assert report.failure.code == "secrets.reseal.changed"
    assert store.tables["accounts"] == _accounts()


def test_runs_two_columns_of_one_table_in_one_transaction() -> None:
    rows = [{"id": 1, "a": legacy("x"), "b": legacy("y")}]
    store = MemoryStore({"t": rows})
    plan = [
        ResealColumn("t", "a", open_legacy, lambda row: f"a:{row['id']}"),
        ResealColumn("t", "b", open_legacy, lambda row: f"b:{row['id']}"),
    ]
    report = reseal(plan, BOX, store)
    assert store.transactions == ["t"]
    assert [c.sealed for c in report.columns] == [1, 1]
    assert BOX.open(store.tables["t"][0]["b"], "b:1") == "y"


@pytest.mark.parametrize(
    ("table", "column"),
    [("accounts;drop", "c"), ("a.b.c", "c"), ("accounts", "pass word")],
)
def test_refuses_a_column_with_a_name_that_is_not_sql(table: str, column: str) -> None:
    with pytest.raises(LaunchwrightError) as info:
        ResealColumn(table, column, open_legacy, account_context)
    assert info.value.code == "secrets.reseal.plan"


SMTP = ResealColumn(
    "settings", "document", open_legacy, account_context, json_path=("smtp", "password")
)


def _settings(document: Any) -> MemoryStore:
    return MemoryStore({"settings": [{"id": 1, "document": document}]})


def test_reseals_a_value_at_a_json_path_and_keeps_the_rest_of_the_document() -> None:
    store = _settings({"smtp": {"password": legacy("mail-pass"), "host": "h"}, "theme": "dark"})
    report = reseal([SMTP], BOX, store)
    assert report.failure is None
    document = store.tables["settings"][0]["document"]
    assert BOX.open(document["smtp"]["password"], "account:1") == "mail-pass"
    assert (document["smtp"]["host"], document["theme"]) == ("h", "dark")
    assert [(c.label, c.sealed) for c in report.columns] == [
        ("settings.document#/smtp/password", 1)
    ]


def test_skips_a_json_path_that_the_document_does_not_hold() -> None:
    report = reseal([SMTP], BOX, _settings({"smtp": {"host": "h"}}))
    assert [(c.read, c.sealed, c.skipped) for c in report.columns] == [(1, 0, 1)]


def test_stops_at_a_json_column_that_holds_no_json() -> None:
    report = reseal([SMTP], BOX, _settings("not json"))
    assert report.failure is not None
    assert (report.failure.code, report.failure.context["path"]) == (
        "secrets.reseal.read",
        "smtp/password",
    )


def test_runs_setup_before_the_rows_and_teardown_after_the_last_write() -> None:
    store = _store()
    table = ResealTable("accounts", setup=("set local a = 1",), teardown=("set local a = 0",))
    report = reseal([PASSWORD, table], BOX, store)
    assert report.failure is None
    assert store.statements == ["set local a = 1", "fetch 1000", "set local a = 0"]


def test_refuses_a_table_entry_without_a_column_and_a_second_entry() -> None:
    lone = ResealTable("users", setup=("select 1",))
    for plan in ([PASSWORD, lone], [PASSWORD, ResealTable("accounts"), ResealTable("accounts")]):
        with pytest.raises(LaunchwrightError) as info:
            reseal(plan, BOX, _store())
        assert info.value.code == "secrets.reseal.plan"


def test_dry_run_collects_every_bad_value_into_failures() -> None:
    store = _store()
    store.tables["accounts"][0]["password_sealed"] = "garbage"
    store.tables["accounts"][1]["password_sealed"] = "legacy:not-base64!"
    store.tables["tenants"][0]["smtp_sealed"] = "broken"
    report = reseal([PASSWORD, TENANT_SMTP], BOX, store, dry_run=True)
    assert [(f.context["table"], f.context["row"]) for f in report.failures] == [
        ("accounts", "1"),
        ("accounts", "2"),
        ("tenants", "t1"),
    ]
    assert [(c.read, c.failed) for c in report.columns] == [(3, 2), (1, 1)]
    assert report.failure is report.failures[0]


def test_dry_run_goes_on_after_a_table_with_a_database_failure() -> None:
    store = MemoryStore({"accounts": _accounts(), "tenants": []}, down={"accounts"})
    tenant = ResealColumn("tenants", "smtp_sealed", open_legacy, account_context)
    report = reseal([PASSWORD, tenant], BOX, store, dry_run=True)
    assert [f.code for f in report.failures] == ["secrets.reseal.db"]
    assert store.transactions == ["accounts", "tenants"]


def test_reads_only_the_needed_columns_in_batches() -> None:
    rows = [
        {"id": i, "tenant": "t", "note": "n", "password_sealed": legacy(f"p{i}")} for i in (1, 2, 3)
    ]
    store = MemoryStore({"accounts": rows}, batch_size=2)
    seen: list[set[str]] = []

    def context(row: Any) -> str:
        seen.append(set(row))
        return f"account:{row['tenant']}:{row['id']}"

    column = ResealColumn("accounts", "password_sealed", open_legacy, context, needs=("tenant",))
    report = reseal([column], BOX, store)
    assert store.read_columns == [["id", "password_sealed", "tenant"]]
    assert store.statements == ["fetch 2", "fetch 2"]
    assert seen[0] == {"id", "password_sealed", "tenant"}
    assert [(c.read, c.sealed) for c in report.columns] == [(3, 3)]


def test_reads_every_column_when_a_column_of_the_table_has_no_needs() -> None:
    store = _store()
    needs = ResealColumn("accounts", "password_sealed", open_legacy, account_context, needs=())
    other = ResealColumn("accounts", "other", open_legacy, account_context)
    reseal([needs, other], BOX, store)
    assert store.read_columns == [None]


def test_reseals_the_row_of_a_composite_id() -> None:
    rows = [
        {"tenant": "a", "id": 1, "password_sealed": legacy("pass-a")},
        {"tenant": "b", "id": 1, "password_sealed": legacy("pass-b")},
    ]
    store = MemoryStore({"accounts": rows})
    column = ResealColumn(
        "accounts",
        "password_sealed",
        open_legacy,
        lambda row: f"account:{row['tenant']}:{row['id']}",
        id=("tenant", "id"),
    )
    report = reseal([column], BOX, store)
    assert report.failure is None
    first, second = store.tables["accounts"]
    assert BOX.open(first["password_sealed"], "account:a:1") == "pass-a"
    assert BOX.open(second["password_sealed"], "account:b:1") == "pass-b"


def test_names_each_column_of_a_composite_id_in_a_failure() -> None:
    rows = [{"tenant": "a", "id": 1, "password_sealed": "garbage"}]
    column = ResealColumn(
        "accounts", "password_sealed", open_legacy, account_context, id=("tenant", "id")
    )
    report = reseal([column], BOX, MemoryStore({"accounts": rows}))
    assert report.failure is not None
    assert report.failure.context["row"] == "a,1"
    assert "of row tenant,id=a,1" in report.failure.message


@pytest.mark.parametrize(
    "options",
    [{"id": ()}, {"id": ("tenant", "a b")}, {"json_path": "smtp"}, {"needs": ("x;y",)}],
)
def test_refuses_a_bad_id_json_path_or_needs(options: dict[str, Any]) -> None:
    with pytest.raises(LaunchwrightError) as info:
        ResealColumn("accounts", "c", open_legacy, account_context, **options)
    assert info.value.code == "secrets.reseal.plan"


def test_fetches_the_batch_size_of_the_table_entry_before_the_run_size() -> None:
    store = _store()
    reseal([PASSWORD, TENANT_SMTP, ResealTable("accounts", batch_size=2)], BOX, store, batch_size=1)
    assert store.statements == ["fetch 2", "fetch 2", "fetch 1"]


def test_fetches_the_store_size_when_no_batch_size_is_set() -> None:
    store = _store()
    reseal([PASSWORD], BOX, store)
    assert store.statements == ["fetch 1000"]


@pytest.mark.parametrize("size", [0, -1, True])
def test_refuses_a_batch_size_below_one_or_not_an_integer(size: int) -> None:
    with pytest.raises(LaunchwrightError) as table:
        ResealTable("accounts", batch_size=size)
    with pytest.raises(LaunchwrightError) as run:
        reseal([PASSWORD], BOX, _store(), batch_size=size)
    assert (table.value.code, run.value.code) == ("secrets.reseal.plan", "secrets.reseal.plan")
