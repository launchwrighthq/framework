"""The statements, the cursor and the CSV cells of the Python read side, without a database."""

import base64
import json
from typing import Any

import pytest
from launchwright.audit import AuditQuery, build_export, build_query, csv_cell, like_pattern
from launchwright.audit.services.query import Order, build_count, decode_cursor, encode_cursor
from launchwright.kernel import LaunchwrightError
from sqlalchemy.dialects import postgresql

TENANT = "0190f0f0-0000-7000-8000-000000000001"
ROW_ID = "0190f0f0-0000-7000-8000-0000000000aa"
AT_TEXT = "2000-01-01 00:00:00.123456+00"


def sql_of(statement: Any) -> str:
    return str(statement.compile(dialect=postgresql.dialect()))


def test_like_pattern_matches_the_wildcards_only_as_themselves() -> None:
    assert like_pattern("50%_off\\x") == "%50\\%\\_off\\\\x%"


def test_decode_cursor_reads_the_cursor_that_ts_writes() -> None:
    ts_cursor = base64.urlsafe_b64encode(
        json.dumps([AT_TEXT, ROW_ID], separators=(",", ":")).encode()
    )
    assert decode_cursor(ts_cursor.decode().rstrip("=")) == (AT_TEXT, ROW_ID, None)
    assert encode_cursor(AT_TEXT, ROW_ID) == ts_cursor.decode().rstrip("=")


@pytest.mark.parametrize(
    "cursor",
    ["nope", encode_cursor(AT_TEXT, "not-a-uuid"), base64.urlsafe_b64encode(b"[1,2]").decode()],
)
def test_decode_cursor_refuses_a_bad_cursor(cursor: str) -> None:
    with pytest.raises(LaunchwrightError) as caught:
        decode_cursor(cursor)
    assert caught.value.code == "audit.query.cursor"


@pytest.mark.parametrize(
    ("changes", "code"),
    [
        ({"limit": 0}, "db.page.invalid"),
        ({"limit": 201}, "db.page.invalid"),
        ({"order": "up"}, "audit.query.order"),
        ({"tenant_id": "nope"}, "db.tenant.invalid"),
        ({"cursor": "nope"}, "audit.query.cursor"),
    ],
)
def test_build_query_refuses_a_bad_query(changes: dict[str, Any], code: str) -> None:
    with pytest.raises(LaunchwrightError) as caught:
        build_query(AuditQuery(**{"tenant_id": TENANT, **changes}))
    assert caught.value.code == code


def test_build_query_searches_the_five_columns_with_ilike() -> None:
    text = sql_of(build_query(AuditQuery(tenant_id=TENANT, q="refund")))
    for column in ("action", "entity", "entity_id", "actor_id", "reason"):
        assert f"audit_log.{column} ILIKE" in text


def test_build_query_pages_after_the_cursor_in_the_order_of_the_query() -> None:
    cursor = encode_cursor(AT_TEXT, ROW_ID)
    asc = sql_of(build_query(AuditQuery(tenant_id=TENANT, order="asc", cursor=cursor)))
    desc = sql_of(build_query(AuditQuery(tenant_id=TENANT, cursor=cursor)))
    assert "(audit_log.at, audit_log.id) > (CAST(" in asc
    assert "ORDER BY audit_log.at ASC, audit_log.id ASC" in asc
    assert "(audit_log.at, audit_log.id) < (CAST(" in desc
    assert "ORDER BY audit_log.at DESC, audit_log.id DESC" in desc


def test_build_export_counts_and_caps_the_rows_at_export_max() -> None:
    count, rows = build_export(AuditQuery(tenant_id=TENANT, action="a.b"), export_max=7)
    assert "count(*)" in sql_of(count)
    assert "LIMIT" in sql_of(rows)
    assert 7 in rows.compile().params.values()


@pytest.mark.parametrize(
    ("value", "cell"),
    [
        ("=SUM(A1:A2)", "'=SUM(A1:A2)"),
        ("-1", "'-1"),
        ("@cmd", "'@cmd"),
        ("plain", "plain"),
        ("a,b", '"a,b"'),
        ('say "hi"', '"say ""hi"""'),
        (None, ""),
    ],
)
def test_csv_cell_guards_and_quotes_as_ts_does(value: str | None, cell: str) -> None:
    assert csv_cell(value) == cell


def test_decode_cursor_reads_the_sort_field_and_value_of_a_field_order() -> None:
    cursor = encode_cursor(AT_TEXT, ROW_ID, ("actor", "user-ann"))
    assert decode_cursor(cursor) == (AT_TEXT, ROW_ID, ("actor", "user-ann"))
    assert decode_cursor(encode_cursor(AT_TEXT, ROW_ID)) == (AT_TEXT, ROW_ID, None)


@pytest.mark.parametrize(
    ("order", "expected"),
    [
        ("actor", "ORDER BY audit_log.actor_id ASC, audit_log.at ASC, audit_log.id ASC"),
        ("-actor", "ORDER BY audit_log.actor_id DESC, audit_log.at DESC, audit_log.id DESC"),
        ("action", "ORDER BY audit_log.action ASC, audit_log.at ASC, audit_log.id ASC"),
        ("-action", "ORDER BY audit_log.action DESC, audit_log.at DESC, audit_log.id DESC"),
        ("at", "ORDER BY audit_log.at ASC, audit_log.id ASC"),
        ("-at", "ORDER BY audit_log.at DESC, audit_log.id DESC"),
    ],
)
def test_build_query_sorts_by_the_field_of_the_order_then_by_time(
    order: Order, expected: str
) -> None:
    assert expected in sql_of(build_query(AuditQuery(tenant_id=TENANT, order=order)))


def test_build_query_skips_the_offset_rows_after_the_limit() -> None:
    statement = build_query(AuditQuery(tenant_id=TENANT, limit=10, offset=20, order="actor"))
    assert "LIMIT %(param_1)s::INTEGER OFFSET %(param_2)s::INTEGER" in sql_of(statement)
    assert {11, 20} <= set(statement.compile().params.values())
    assert "OFFSET" not in sql_of(build_query(AuditQuery(tenant_id=TENANT)))


def test_build_query_pages_after_a_cursor_of_a_field_order() -> None:
    cursor = encode_cursor(AT_TEXT, ROW_ID, ("action", "a.b"))
    text = sql_of(build_query(AuditQuery(tenant_id=TENANT, order="-action", cursor=cursor)))
    assert "(audit_log.action, audit_log.at, audit_log.id) < (%(param_1)s::VARCHAR, CAST(" in text


TIME_CURSOR = encode_cursor(AT_TEXT, ROW_ID)
ACTOR_CURSOR = encode_cursor(AT_TEXT, ROW_ID, ("actor", "a"))


@pytest.mark.parametrize(
    ("changes", "code"),
    [
        ({"offset": -1}, "audit.query.offset"),
        ({"offset": True}, "audit.query.offset"),
        ({"offset": 1, "cursor": TIME_CURSOR}, "audit.query.offset"),
        ({"order": "-up"}, "audit.query.order"),
        ({"order": "actor", "cursor": TIME_CURSOR}, "audit.query.cursor"),
        ({"cursor": ACTOR_CURSOR}, "audit.query.cursor"),
        ({"order": "action", "cursor": ACTOR_CURSOR}, "audit.query.cursor"),
    ],
)
def test_build_query_refuses_a_bad_offset_order_or_cursor(
    changes: dict[str, Any], code: str
) -> None:
    with pytest.raises(LaunchwrightError) as caught:
        build_query(AuditQuery(tenant_id=TENANT, **changes))
    assert caught.value.code == code


@pytest.mark.parametrize(("order", "direction"), [("entity", "ASC"), ("-entity", "DESC")])
def test_build_query_sorts_by_the_entity_with_no_entity_as_empty_text(
    order: Order, direction: str
) -> None:
    text = sql_of(build_query(AuditQuery(tenant_id=TENANT, order=order)))
    head = "ORDER BY coalesce(audit_log.entity, %(coalesce_1)s::VARCHAR)"
    assert f"{head} {direction}, audit_log.at {direction}, audit_log.id {direction}" in text


def test_build_query_pages_after_a_cursor_of_the_entity_order() -> None:
    cursor = encode_cursor(AT_TEXT, ROW_ID, ("entity", ""))
    text = sql_of(build_query(AuditQuery(tenant_id=TENANT, order="entity", cursor=cursor)))
    assert "(coalesce(audit_log.entity, " in text
    assert ", audit_log.at, audit_log.id) > (" in text


def test_build_count_counts_the_matches_with_no_order_and_no_page() -> None:
    text = sql_of(build_count(AuditQuery(tenant_id=TENANT, action="a.b", order="-actor", limit=5)))
    assert text.startswith("SELECT count(*) AS count_1 \nFROM audit_log \nWHERE")
    assert "audit_log.action = " in text
    assert "ORDER BY" not in text
    assert "LIMIT" not in text
