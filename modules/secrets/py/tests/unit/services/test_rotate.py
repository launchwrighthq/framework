from typing import Any

from launchwright.secrets import ROTATE, ResealColumn, ResealTable, SealedBox, reseal

from ...support.reseal_store import INDEX_KEY, KEY, KEY_2, MemoryStore, account_context

ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789"


def _never(value: str, row: Any) -> str:
    raise AssertionError("ROTATE replaces the reader of the plan")


PLAN = [ResealColumn("accounts", "password_sealed", _never, account_context)]


def _sealed_store(box: SealedBox) -> MemoryStore:
    rows = [{"id": i, "password_sealed": box.seal(f"pass-{i}", f"account:{i}")} for i in (1, 2)]
    return MemoryStore({"accounts": rows})


def test_reseals_every_value_of_an_earlier_key_id() -> None:
    old = SealedBox(None, INDEX_KEY, keys={"k1": KEY})
    new = SealedBox(None, INDEX_KEY, keys={"k1": KEY, "k2": KEY_2}, current="k2", derive_key="k1")
    store = _sealed_store(old)
    report = reseal(ROTATE.columns(PLAN, new), new, store)
    assert report.failure is None
    for row in store.tables["accounts"]:
        assert row["password_sealed"].startswith("v2.k2.")
        assert new.open(row["password_sealed"], f"account:{row['id']}") == f"pass-{row['id']}"


def test_keeps_derive_output_byte_identical_after_rotation() -> None:
    old = SealedBox(None, INDEX_KEY, keys={"k1": KEY})
    new = SealedBox(None, INDEX_KEY, keys={"k1": KEY, "k2": KEY_2}, current="k2", derive_key="k1")
    reseal(ROTATE.columns(PLAN, new), new, _sealed_store(old))
    assert new.derive("service:office", ALPHABET, 20) == old.derive("service:office", ALPHABET, 20)


def test_moves_v1_values_of_the_default_key_to_the_new_key_id() -> None:
    old = SealedBox(KEY, INDEX_KEY)
    new = SealedBox(KEY, INDEX_KEY, keys={"k2": KEY_2}, current="k2")
    store = _sealed_store(old)
    assert store.tables["accounts"][0]["password_sealed"].startswith("v1.")
    reseal(ROTATE.columns(PLAN, new), new, store)
    assert new.open(store.tables["accounts"][0]["password_sealed"], "account:1") == "pass-1"
    assert new.derive("pin:7", "0123456789", 6) == old.derive("pin:7", "0123456789", 6)


def test_skips_every_row_on_a_second_rotation() -> None:
    old = SealedBox(None, INDEX_KEY, keys={"k1": KEY})
    new = SealedBox(None, INDEX_KEY, keys={"k1": KEY, "k2": KEY_2}, current="k2", derive_key="k1")
    store = _sealed_store(old)
    reseal(ROTATE.columns(PLAN, new), new, store)
    report = reseal(ROTATE.columns(PLAN, new), new, store)
    assert [(c.sealed, c.skipped) for c in report.columns] == [(0, 2)]


def test_stops_at_a_value_sealed_for_another_row() -> None:
    old = SealedBox(None, INDEX_KEY, keys={"k1": KEY})
    new = SealedBox(None, INDEX_KEY, keys={"k1": KEY, "k2": KEY_2}, current="k2", derive_key="k1")
    store = _sealed_store(old)
    rows = store.tables["accounts"]
    rows[1]["password_sealed"] = rows[0]["password_sealed"]
    before = [dict(r) for r in rows]
    report = reseal(ROTATE.columns(PLAN, new), new, store)
    assert report.failure is not None
    assert report.failure.context["row"] == "2"
    assert store.tables["accounts"] == before


def test_keeps_the_table_entries_of_the_project_plan() -> None:
    new = SealedBox(None, INDEX_KEY, keys={"k1": KEY, "k2": KEY_2}, current="k2", derive_key="k1")
    table = ResealTable("accounts", setup=("select 1",))
    store = _sealed_store(SealedBox(None, INDEX_KEY, keys={"k1": KEY}))
    report = reseal(ROTATE.columns([*PLAN, table], new), new, store)
    assert report.failure is None
    assert store.statements == ["select 1", "fetch 1000"]
