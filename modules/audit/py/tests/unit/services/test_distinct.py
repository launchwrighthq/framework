"""The select of the distinct values of one filter field, without a database."""

from typing import Any

import pytest
from launchwright.audit import build_distinct
from launchwright.kernel import LaunchwrightError
from sqlalchemy.dialects import postgresql

TENANT = "0190f0f0-0000-7000-8000-000000000001"


def sql_of(statement: Any) -> str:
    return str(statement.compile(dialect=postgresql.dialect()))


@pytest.mark.parametrize(
    ("field", "column"),
    [("actor", "actor_id"), ("action", "action"), ("entity", "entity"), ("tenant_id", "tenant_id")],
)
def test_build_distinct_selects_each_value_of_the_column_once_in_order(
    field: Any, column: str
) -> None:
    text = sql_of(build_distinct(field, tenant_id=TENANT))
    value = f"CAST(audit_log.{column} AS TEXT)"
    assert text.startswith(f"SELECT DISTINCT {value} AS value")
    assert f"audit_log.{column} IS NOT NULL" in text
    assert "audit_log.tenant_id = %(tenant_id_1)s" in text
    assert text.endswith(f"ORDER BY {value} \n LIMIT %(param_1)s::INTEGER")


def test_build_distinct_keeps_the_values_that_hold_q_and_caps_the_limit() -> None:
    statement = build_distinct("action", tenant_id=TENANT, q="Re%", limit=5)
    assert "CAST(audit_log.action AS TEXT) ILIKE %(param_1)s" in sql_of(statement)
    params = statement.compile().params
    assert "%Re\\%%" in params.values()
    assert 5 in params.values()
    assert 200 in build_distinct("action", tenant_id=TENANT).compile().params.values()


def test_build_distinct_reads_every_tenant_for_tenant_id_none() -> None:
    assert "tenant_id =" not in sql_of(build_distinct("tenant_id", tenant_id=None))


@pytest.mark.parametrize(
    ("field", "changes", "code"),
    [
        ("reason", {}, "audit.distinct.field"),
        ("action", {"limit": 0}, "audit.query.limit"),
        ("action", {"limit": 201}, "audit.query.limit"),
        ("action", {"tenant_id": "nope"}, "db.tenant.invalid"),
    ],
)
def test_build_distinct_refuses_a_bad_field_limit_or_tenant(
    field: Any, changes: dict[str, Any], code: str
) -> None:
    args: dict[str, Any] = {"tenant_id": TENANT, **changes}
    with pytest.raises(LaunchwrightError) as caught:
        build_distinct(field, tenant_id=args["tenant_id"], limit=args.get("limit"))
    assert caught.value.code == code
