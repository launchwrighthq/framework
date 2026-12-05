"""The diff, redaction and row checks of the Python write side, without a database."""

import uuid
from datetime import UTC, datetime
from typing import Any

import pytest
from launchwright.audit import (
    Actor,
    AuditEntry,
    AuditLog,
    audit_row,
    build_record,
    changed_keys,
    json_equal,
    stored_diff,
    to_json,
    uuid7,
)
from launchwright.kernel import LaunchwrightError
from launchwright.testing import FakeClock

TENANT = "0190f0f0-0000-7000-8000-000000000001"
ANN = Actor(user_id="user-ann", tenant_id=TENANT, via="session")


def test_changed_keys_keeps_only_the_changed_top_level_keys() -> None:
    before = {"name": "Ann", "tags": ["a"], "plan": {"tier": 1}, "gone": 1}
    after = {"name": "Ann", "tags": ["a", "b"], "plan": {"tier": 1}, "added": True}
    assert changed_keys(before, after) == (
        {"tags": ["a"], "gone": 1},
        {"tags": ["a", "b"], "added": True},
    )


def test_changed_keys_keeps_each_side_whole_for_a_create_or_a_delete() -> None:
    assert changed_keys(None, {"a": 1}) == (None, {"a": 1})
    assert changed_keys({"a": 1}, None) == ({"a": 1}, None)
    assert changed_keys([1], [2]) == ([1], [2])


def test_json_equal_follows_the_ts_rules() -> None:
    assert json_equal({"a": 1, "b": [1, 2]}, {"b": [1, 2], "a": 1})
    assert not json_equal(True, 1)
    assert not json_equal([1, 2], [2, 1])
    assert changed_keys({"a": 1}, {"a": True}) == ({"a": 1}, {"a": True})


def test_to_json_formats_a_datetime_as_ts_does() -> None:
    at = datetime(2030, 1, 2, 3, 4, 5, 678900, tzinfo=UTC)
    assert to_json({"at": at, "id": uuid.UUID(int=1)}) == {
        "at": "2030-01-02T03:04:05.678Z",
        "id": "00000000-0000-0000-0000-000000000001",
    }


def test_to_json_raises_for_a_cycle() -> None:
    cycle: dict[str, Any] = {}
    cycle["self"] = cycle
    with pytest.raises(LaunchwrightError) as caught:
        to_json(cycle)
    assert caught.value.code == "audit.value.json"


def test_stored_diff_diffs_first_and_redacts_after() -> None:
    assert stored_diff(
        {"password": "old", "apiKey": "k", "name": "A"},
        {"password": "new", "apiKey": "k", "name": "B"},
    ) == ({"password": "[redacted]", "name": "A"}, {"password": "[redacted]", "name": "B"})
    assert stored_diff(None, {"profile": {"phone": "+1"}}, ["phone"]) == (
        None,
        {"profile": {"phone": "[redacted]"}},
    )


def test_audit_row_records_the_real_actor_of_an_impersonated_write() -> None:
    actor = Actor(user_id="user-bob", tenant_id=TENANT, via="mcp", impersonator_id="user-admin")
    row = audit_row(
        actor=actor,
        action="a.b",
        entity="e",
        entity_id="1",
        before=None,
        after=None,
        tenant_id=TENANT,
    )
    assert (row["actor_id"], row["impersonator_id"], row["via"]) == (
        "user-bob",
        "user-admin",
        "mcp",
    )
    assert uuid.UUID(row["id"]).version == 7


@pytest.mark.parametrize(
    ("changes", "field"),
    [({"action": ""}, "action"), ({"tenant_id": "nope"}, "tenant_id"), ({"via": "fax"}, "via")],
)
def test_audit_row_refuses_a_bad_row(changes: dict[str, Any], field: str) -> None:
    args: dict[str, Any] = {
        "actor": ANN,
        "action": "a.b",
        "entity": "e",
        "entity_id": "1",
        "before": None,
        "after": None,
        "tenant_id": TENANT,
        **changes,
    }
    with pytest.raises(LaunchwrightError) as caught:
        audit_row(**args)
    assert caught.value.code == "audit.record.invalid"
    assert caught.value.context["field"] == field


def test_uuid7_sorts_by_time() -> None:
    first = uuid7()
    assert uuid.UUID(first).version == 7
    assert first[:8] <= uuid7()[:8]


def test_audit_log_has_no_update_or_delete_api() -> None:
    for name in ("update", "delete", "remove"):
        assert not hasattr(AuditLog, name)


def test_audit_row_carries_the_reason_and_the_client_address() -> None:
    row = audit_row(
        actor=ANN,
        action="notes.delete",
        entity="note",
        entity_id="c1",
        before=None,
        after=None,
        tenant_id=TENANT,
        reason="Duplicate",
        ip="203.0.113.9",
    )
    assert (row["reason"], row["ip"]) == ("Duplicate", "203.0.113.9")


def test_audit_row_leaves_the_reason_and_the_address_null_by_default() -> None:
    row = audit_row(
        actor=ANN,
        action="notes.delete",
        entity="note",
        entity_id="c1",
        before=None,
        after=None,
        tenant_id=TENANT,
    )
    assert (row["reason"], row["ip"]) == (None, None)


def test_build_record_gives_one_insert_at_the_given_time(clock: FakeClock) -> None:
    entry = AuditEntry(
        action="notes.update",
        entity="note",
        entity_id="c1",
        tenant_id=TENANT,
        before={"name": "A", "token": "t1", "same": 1},
        after={"name": "B", "token": "t2", "same": 1},
    )
    statements = build_record(entry, actor=ANN, at=clock.now(), row_id="r1")
    assert len(statements) == 1
    params = statements[0].compile().params
    assert (params["id"], params["at"], params["actor_id"]) == ("r1", clock.now(), "user-ann")
    assert (params["before"], params["after"]) == (
        {"name": "A", "token": "[redacted]"},
        {"name": "B", "token": "[redacted]"},
    )


def test_build_record_takes_the_id_time_from_the_given_time(clock: FakeClock) -> None:
    entry = AuditEntry(action="a.b", entity="e", entity_id="1", tenant_id=TENANT)
    (statement,) = build_record(entry, actor=ANN, at=clock.now())
    row_id = uuid.UUID(statement.compile().params["id"])
    assert int.from_bytes(row_id.bytes[:6], "big") == int(clock.timestamp() * 1000)
    assert statement.compile().params["at"] == clock.now()


def test_audit_row_keeps_a_key_of_allow_and_still_redacts_a_key_of_redact_keys() -> None:
    row = audit_row(
        actor=ANN,
        action="a.b",
        entity="e",
        entity_id="1",
        before=None,
        after={"sort_key": "b", "api_key": "k", "phone": "1", "monkey": "m"},
        tenant_id=TENANT,
        meta={"sort_key": "a"},
        redact_keys=["phone"],
        allow=["sort_key", "phone"],
    )
    assert row["after"] == {
        "sort_key": "b",
        "api_key": "[redacted]",
        "phone": "[redacted]",
        "monkey": "m",
    }
    assert row["meta"] == {"sort_key": "a"}


def test_audit_entry_without_an_entity_gives_a_row_with_null_entity_columns(
    clock: FakeClock,
) -> None:
    entry = AuditEntry(action="jobs.sweep", tenant_id=TENANT, after={"removed": 3})
    (statement,) = build_record(entry, actor=ANN, at=clock.now())
    params = statement.compile().params
    assert (params["entity"], params["entity_id"]) == (None, None)
    row = audit_row(
        actor=ANN, action="a.b", entity="settings", before=None, after=None, tenant_id=TENANT
    )
    assert (row["entity"], row["entity_id"]) == ("settings", None)


@pytest.mark.parametrize(("entity", "entity_id"), [("", "1"), ("e", "")])
def test_audit_row_refuses_an_empty_entity_or_entity_id(entity: str, entity_id: str) -> None:
    with pytest.raises(LaunchwrightError) as caught:
        audit_row(
            actor=ANN,
            action="a.b",
            entity=entity,
            entity_id=entity_id,
            before=None,
            after=None,
            tenant_id=TENANT,
        )
    assert caught.value.code == "audit.record.invalid"
