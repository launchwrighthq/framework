"""verify_session without a database: the refusals before a query, and the rules on one row."""

import hashlib
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from typing import Any, cast

import pytest
from launchwright.auth import verify_session
from launchwright.kernel import Actor, LaunchwrightError
from sqlalchemy.ext.asyncio import AsyncSession

TOKEN = "t" * 43
NOW = datetime(2026, 11, 30, 12, tzinfo=UTC)


class OneRow:
    """An AsyncSession that answers each query with one row and keeps the SQL it got."""

    def __init__(self, row: dict[str, Any] | None) -> None:
        self.row = None if row is None else SimpleNamespace(**row)
        self.sql: list[str] = []

    async def execute(self, query: Any) -> Any:
        compiled = query.compile()
        self.sql.append(str(compiled))
        self.params = compiled.params
        return SimpleNamespace(first=lambda: self.row)


def row(**change: Any) -> dict[str, Any]:
    base = {
        "user_id": "u1",
        "tenant_id": "t1",
        "kind": "user",
        "impersonator_id": None,
        "transport": "cookie",
        "last_seen_at": NOW - timedelta(minutes=5),
        "audience": "default",
        "idle_ms": None,
    }
    return {**base, **change}


async def check(db: OneRow, token: str = TOKEN, **options: Any) -> Actor | None:
    return await verify_session(cast(AsyncSession, db), token, now=NOW, **options)


async def test_a_malformed_token_is_refused_before_any_query() -> None:
    db = OneRow(row())
    assert await check(db, "short") is None
    assert await check(db, "x" * 44) is None
    assert db.sql == []


async def test_an_unknown_table_key_is_refused() -> None:
    with pytest.raises(LaunchwrightError) as caught:
        await check(OneRow(row()), tables={"logins": "x"})
    assert caught.value.code == "auth.tables.unknown"


async def test_an_idle_ttl_of_zero_is_refused() -> None:
    with pytest.raises(LaunchwrightError) as caught:
        await check(OneRow(row()), idle_ms=0)
    assert caught.value.code == "auth.sessions.idle"


async def test_the_query_uses_the_table_map_and_the_token_hash() -> None:
    db = OneRow(row())
    tables = {"sessions": "app_sessions", "totp": "app_totp"}
    actor = await check(db, tables=tables)
    assert actor == Actor(user_id="u1", tenant_id="t1", via="session")
    assert "app_sessions" in db.sql[0]
    assert "auth_users" in db.sql[0]
    assert hashlib.sha256(TOKEN.encode()).hexdigest() in db.params.values()


async def test_the_transport_must_match() -> None:
    assert await check(OneRow(row(transport="bearer"))) is None
    assert await check(OneRow(row(transport="bearer")), transport="bearer") is not None
    assert await check(OneRow(row(transport=None))) is not None


OPERATOR = {"cookie": "__Host-lw_operator", "idleMs": 15 * 60_000}


def config(**operator: Any) -> dict[str, Any]:
    return {"sessions": {"audiences": {"operator": {**OPERATOR, **operator}}}}


async def test_the_audience_must_match() -> None:
    operator = row(audience="operator")
    assert await check(OneRow(operator)) is None
    assert await check(OneRow(operator), audience="operator", config=config()) is not None
    assert await check(OneRow(row()), audience="operator", config=config()) is None


async def test_refuses_a_named_audience_without_the_auth_config() -> None:
    with pytest.raises(LaunchwrightError) as caught:
        await check(OneRow(row(audience="operator")), audience="operator")
    assert caught.value.code == "auth.sessions.config"


async def test_refuses_an_audience_that_the_auth_config_does_not_hold() -> None:
    with pytest.raises(LaunchwrightError) as caught:
        await check(OneRow(row(audience="partner")), audience="partner", config=config())
    assert caught.value.code == "auth.audience.unknown"


async def test_applies_the_idle_ttl_of_the_audience_from_the_config() -> None:
    seen = NOW - timedelta(milliseconds=OPERATOR["idleMs"] + 1)
    idle = row(audience="operator", last_seen_at=seen)
    assert await check(OneRow(idle), audience="operator", config=config()) is None
    assert await check(OneRow(idle), audience="operator", config=config(idleMs=None)) is not None
    plain = {"sessions": {"idleMs": OPERATOR["idleMs"]}}
    assert await check(OneRow(row(last_seen_at=seen)), config=plain) is None


async def test_refuses_a_user_without_a_second_factor_in_a_totp_audience() -> None:
    db = OneRow(row(audience="operator", factor=False))
    tables = {"totp": "app_totp"}
    with pytest.raises(LaunchwrightError) as caught:
        await check(db, audience="operator", config=config(totpRequired=True), tables=tables)
    assert caught.value.code == "auth.totp.required"
    assert "app_totp" in db.sql[0]
    enrolled = OneRow(row(audience="operator", factor=True))
    assert await check(enrolled, audience="operator", config=config(totpRequired=True)) is not None


async def test_accepts_an_impersonation_without_a_second_factor_in_a_totp_audience() -> None:
    imp = row(audience="operator", kind="impersonation", impersonator_id="admin", factor=False)
    actor = await check(OneRow(imp), audience="operator", config=config(totpRequired=True))
    assert actor is not None
    assert actor.impersonator_id == "admin"


async def test_the_idle_ttl_of_the_kind_applies() -> None:
    idle = row(last_seen_at=NOW - timedelta(minutes=31))
    assert await check(OneRow(idle)) is not None
    assert await check(OneRow(idle), idle_ms=30 * 60_000) is None
    imp = row(kind="impersonation", impersonator_id="admin", last_seen_at=idle["last_seen_at"])
    assert await check(OneRow(imp)) is None
    actor = await check(OneRow(imp), impersonation_idle_ms=60 * 60_000)
    assert actor is not None
    assert actor.impersonator_id == "admin"


async def test_the_idle_ttl_of_the_session_row_wins() -> None:
    seen = NOW - timedelta(minutes=59)
    login_as = row(kind="login-as", impersonator_id="op", idle_ms=60 * 60_000, last_seen_at=seen)
    actor = await check(OneRow(login_as))
    assert actor is not None
    assert actor.impersonator_id == "op"
    late = {**login_as, "last_seen_at": NOW - timedelta(minutes=61)}
    assert await check(OneRow(late)) is None


async def test_no_row_gives_none() -> None:
    assert await check(OneRow(None)) is None
