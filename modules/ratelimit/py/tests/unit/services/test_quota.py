"""The quota builders: statements from values, with no I/O."""

import json
import uuid
from datetime import UTC, datetime

import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.ratelimit import QuotaLine, QuotaTables, quota
from sqlalchemy.sql.elements import TextClause

AT = datetime(2026, 5, 1, 12, 0, tzinfo=UTC)
TABLES = QuotaTables("w_t", "r_t")
LINE = QuotaLine("sends.daily", "a", "Asia/Tokyo", 2, 5, 60)


def test_builds_an_ensure_and_a_hold_statement_for_a_reserve() -> None:
    rid = str(uuid.uuid4())
    ensure, hold = quota.build_reserve(
        [LINE], reservation_id=rid, owner="effect:1", at=AT, tables=TABLES
    )
    assert isinstance(ensure, TextClause)
    assert isinstance(hold, TextClause)
    assert ensure.text.startswith("INSERT INTO w_t (policy, subject, day, ends_at")
    params = hold.compile().params
    assert json.loads(params["lines"]) == [
        {
            "policy": "sends.daily",
            "subject": "a",
            "tz": "Asia/Tokyo",
            "cost": 2,
            "lim": 5,
            "hold": 60,
        }
    ]
    assert (params["n"], params["owner"], params["id"], params["at"]) == (1, "effect:1", rid, AT)


def test_builds_one_settle_statement_for_commit_and_release() -> None:
    rid = str(uuid.uuid4())
    (commit,) = quota.build_commit(rid, at=AT, tables=TABLES)
    (release,) = quota.build_release(rid, at=AT, tables=TABLES)
    assert isinstance(commit, TextClause)
    assert isinstance(release, TextClause)
    assert commit.compile().params["to"] == "committed"
    assert "r.state IN ('held', 'released', 'expired')" in commit.text
    assert release.compile().params["to"] == "released"
    assert "r.state IN ('held')" in release.text


def test_builds_one_refund_statement_for_a_whole_or_a_part_of_a_cost() -> None:
    rid = str(uuid.uuid4())
    (whole,) = quota.build_refund(rid, at=AT, tables=TABLES)
    (part,) = quota.build_refund(rid, cost=2, at=AT, tables=TABLES)
    assert isinstance(whole, TextClause)
    assert isinstance(part, TextClause)
    assert whole.compile().params["cost"] is None
    assert part.compile().params["cost"] == 2
    with pytest.raises(LaunchwrightError) as info:
        quota.build_refund(rid, cost=0, at=AT, tables=TABLES)
    assert info.value.code == "ratelimit.cost"


def test_refuses_a_reservation_id_that_is_no_uuid() -> None:
    with pytest.raises(LaunchwrightError) as info:
        quota.build_commit("42", at=AT, tables=TABLES)
    assert info.value.code == "ratelimit.quota.reservation.unknown"


def test_refuses_a_table_name_that_is_no_identifier() -> None:
    with pytest.raises(LaunchwrightError) as info:
        QuotaTables(windows="w; drop table x")
    assert info.value.code == "ratelimit.quota.table"
