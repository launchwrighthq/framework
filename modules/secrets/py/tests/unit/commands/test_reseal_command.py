import io
import json
import sys
from pathlib import Path
from types import ModuleType
from typing import Any

import pytest
from launchwright.kernel import Settings
from launchwright.secrets import ResealColumn, SealedBox
from launchwright.secrets.commands.reseal_command import main, postgres_store
from launchwright.secrets.services.reseal_store import PostgresResealStore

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
CONFIG = f"""
[secrets.sealed]
indexKey = "{INDEX_KEY}"
current = "k2"
deriveKey = "k1"

[secrets.sealed.keys]
k1 = "LW_TEST_SEALED_K1"
k2 = "LW_TEST_SEALED_K2"

[db]
url = "postgresql://127.0.0.1:1/none"
"""


@pytest.fixture(autouse=True)
def app_env(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("LW_TEST_SEALED_K1", KEY)
    monkeypatch.setenv("LW_TEST_SEALED_K2", KEY_2)


@pytest.fixture
def config(tmp_path: Path) -> str:
    path = tmp_path / "lw.toml"
    path.write_text(CONFIG, encoding="utf-8")
    return str(path)


@pytest.fixture(autouse=True)
def plan_module(monkeypatch: pytest.MonkeyPatch) -> ModuleType:
    module = ModuleType("reseal_plan_fixture")
    module.RESEAL_PLAN = [  # type: ignore[attr-defined]
        ResealColumn("accounts", "password_sealed", open_legacy, account_context)
    ]
    module.NOT_A_PLAN = "accounts"  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "reseal_plan_fixture", module)
    return module


def _store(*values: str) -> MemoryStore:
    rows: list[dict[str, Any]] = [
        {"id": i, "password_sealed": v} for i, v in enumerate(values, start=1)
    ]
    return MemoryStore({"accounts": rows})


def _run(store: MemoryStore, *args: str) -> tuple[int, str, str]:
    out, err = io.StringIO(), io.StringIO()
    code = main(list(args), out, err, store)
    return code, out.getvalue(), err.getvalue()


def test_reseals_the_plan_and_prints_the_counts_of_each_column(config: str) -> None:
    store = _store(legacy("one"), legacy("two"))
    code, out, _ = _run(store, "--config", config, "--plan", "reseal_plan_fixture:RESEAL_PLAN")
    assert code == 0
    assert out == "accounts.password_sealed: read 2, sealed 2, skipped 0, failed 0\n"
    assert BOX.open(store.tables["accounts"][1]["password_sealed"], "account:2") == "two"


def test_marks_a_dry_run_in_each_line_and_writes_nothing(config: str) -> None:
    store = _store(legacy("one"))
    plan = "reseal_plan_fixture:RESEAL_PLAN"
    code, out, _ = _run(store, "--config", config, "--plan", plan, "--dry-run")
    assert code == 0
    assert out.endswith("failed 0 (dry run, nothing written)\n")
    assert store.tables["accounts"][0]["password_sealed"] == legacy("one")


def test_exits_1_and_names_the_row_of_a_value_that_does_not_open(config: str) -> None:
    store = _store(legacy("one"), "legacy:secret-text!")
    code, out, err = _run(store, "--config", config, "--plan", "reseal_plan_fixture:RESEAL_PLAN")
    assert code == 1
    assert "(rolled back)" in out
    assert "accounts.password_sealed of row id=2" in err
    assert "secret-text" not in out + err
    assert store.tables["accounts"][0]["password_sealed"] == legacy("one")


def test_prints_the_committed_tables_before_a_database_failure(
    config: str, plan_module: ModuleType
) -> None:
    plan_module.RESEAL_PLAN = [  # type: ignore[attr-defined]
        ResealColumn("accounts", "password_sealed", open_legacy, account_context),
        ResealColumn("users", "password_sealed", open_legacy, account_context),
    ]
    rows = [{"id": 1, "password_sealed": legacy("one")}]
    store = MemoryStore({"accounts": rows, "users": []}, down={"users"})
    code, out, err = _run(store, "--config", config, "--plan", "reseal_plan_fixture:RESEAL_PLAN")
    assert (code, out.splitlines(), err) == (
        1,
        [
            "accounts.password_sealed: read 1, sealed 1, skipped 0, failed 0",
            "users.password_sealed: read 0, sealed 0, skipped 0, failed 0 (rolled back)",
        ],
        "lw secrets reseal: the database failed on table users\n",
    )


def test_rotates_the_columns_of_the_project_plan(config: str) -> None:
    old = SealedBox(None, INDEX_KEY, keys={"k1": KEY})
    store = _store(old.seal("one", "account:1"))
    code, out, _ = _run(
        store,
        "--config",
        config,
        "--plan",
        "launchwright.secrets:ROTATE",
        "--columns",
        "reseal_plan_fixture:RESEAL_PLAN",
    )
    assert code == 0, out
    assert store.tables["accounts"][0]["password_sealed"].startswith("v2.k2.")


@pytest.mark.parametrize(
    ("args", "message"),
    [
        (["--plan", "launchwright.secrets:ROTATE"], "needs --columns"),
        (["--plan", "reseal_plan_fixture:NOT_A_PLAN"], "must be a list of ResealColumn"),
        (["--plan", "reseal_plan_fixture"], "must have the form module.path:NAME"),
        (["--plan", "no_such_module_here:PLAN"], "cannot import"),
    ],
)
def test_exits_2_for_a_bad_plan(config: str, args: list[str], message: str) -> None:
    code, _, err = _run(_store(), "--config", config, *args)
    assert code == 2
    assert message in err


def test_exits_2_and_names_the_key_of_a_bad_sealed_box(tmp_path: Path) -> None:
    path = tmp_path / "lw.toml"
    path.write_text(f'[secrets.sealed]\nindexKey = "{INDEX_KEY}"\ncurrent = "k9"\n', "utf-8")
    plan = "reseal_plan_fixture:RESEAL_PLAN"
    code, _, err = _run(_store(), "--config", str(path), "--plan", plan)
    assert code == 2
    assert "secrets.sealed.key" in err


def test_reads_the_json_config_that_lw_secrets_reseal_writes(tmp_path: Path) -> None:
    path = tmp_path / "config.json"
    sealed = {"indexKey": INDEX_KEY, "keys": {"k1": "LW_TEST_SEALED_K1"}}
    path.write_text(json.dumps({"secrets": {"sealed": sealed}}), "utf-8")
    store = _store(legacy("one"))
    code, out, _ = _run(store, "--config", str(path), "--plan", "reseal_plan_fixture:RESEAL_PLAN")
    assert code == 0, out
    assert store.tables["accounts"][0]["password_sealed"].startswith("v2.k1.")


def test_exits_2_and_names_the_env_key_of_a_key_id_that_the_app_env_lacks(
    config: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("LW_TEST_SEALED_K2")
    code, _, err = _run(_store(), "--config", config, "--plan", "reseal_plan_fixture:RESEAL_PLAN")
    assert code == 2
    assert "secrets.sealed.keys.k2 is invalid: the env key LW_TEST_SEALED_K2 of key id k2" in err


def _db_error(tmp_path: Path, *extra: str) -> tuple[int, str]:
    path = tmp_path / "config.json"
    sealed = {"indexKey": INDEX_KEY, "keys": {"k1": "LW_TEST_SEALED_K1"}}
    path.write_text(json.dumps({"secrets": {"sealed": sealed}, "db": {}}), "utf-8")
    out, err = io.StringIO(), io.StringIO()
    plan = "reseal_plan_fixture:RESEAL_PLAN"
    code = main(["--config", str(path), "--plan", plan, *extra], out, err)
    return code, err.getvalue()


def test_names_the_env_file_of_the_run_in_a_db_config_error(tmp_path: Path) -> None:
    code, err = _db_error(tmp_path, "--env-file", ".env.local")
    assert code == 2
    assert err == (
        "lw secrets reseal: invalid setting: Field required"
        " (module db, key db.url, env file .env.local)\n"
    )


def test_names_the_config_file_in_a_db_config_error_without_an_env_file(
    tmp_path: Path,
) -> None:
    code, err = _db_error(tmp_path)
    assert code == 2
    assert f"env file none, the values come from {tmp_path / 'config.json'})" in err


def test_dry_run_prints_every_bad_value_and_exits_1(config: str) -> None:
    store = _store("garbage", legacy("two"), "legacy:secret-text!")
    plan = "reseal_plan_fixture:RESEAL_PLAN"
    code, out, err = _run(store, "--config", config, "--plan", plan, "--dry-run")
    assert code == 1
    assert out == (
        "accounts.password_sealed: read 3, sealed 1, skipped 0, failed 2"
        " (dry run, nothing written)\n"
    )
    lines = err.splitlines()
    assert [("of row id=1" in lines[0]), ("of row id=3" in lines[1]), len(lines)] == [True, True, 2]
    assert "secret-text" not in out + err


def test_fetches_the_rows_in_batches_of_the_batch_size_flag(config: str) -> None:
    store = _store(legacy("one"), legacy("two"), legacy("three"))
    plan = "reseal_plan_fixture:RESEAL_PLAN"
    code, _, _ = _run(store, "--config", config, "--plan", plan, "--batch-size", "2")
    assert (code, store.statements) == (0, ["fetch 2", "fetch 2"])


@pytest.mark.parametrize("size", ["0", "-3", "many"])
def test_exits_2_for_a_batch_size_that_is_not_a_positive_integer(config: str, size: str) -> None:
    plan = "reseal_plan_fixture:RESEAL_PLAN"
    with pytest.raises(SystemExit) as info:
        _run(_store(), "--config", config, "--plan", plan, "--batch-size", size)
    assert info.value.code == 2


def test_builds_the_store_with_the_fetch_size_of_secrets_reseal_batch_size() -> None:
    sections = {"secrets": {"resealBatchSize": 7}, "db": {"url": "postgresql://127.0.0.1:1/none"}}
    store = postgres_store(Settings(sections, env_file="none"))
    assert isinstance(store, PostgresResealStore)
    assert store.batch_size == 7
