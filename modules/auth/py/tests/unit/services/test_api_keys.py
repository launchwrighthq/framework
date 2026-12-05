"""verify_api_key without a database: a malformed key, and the rules on one row."""

import hashlib
import json
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from typing import Any, cast

import pytest
from launchwright.auth import ApiKeyFormat, verify_api_key
from launchwright.auth.services.api_keys import ApiKeyActor
from sqlalchemy.ext.asyncio import AsyncSession

KEY = "lw_" + "a" * 12 + "b" * 32
NOW = datetime(2026, 11, 30, 12, tzinfo=UTC)
DRIFT = Path(__file__).parents[6] / "contracts" / "drift" / "api-keys.json"
FORMATS: list[dict[str, Any]] = json.loads(DRIFT.read_text(encoding="utf-8"))["formats"]
VECTORS = [(f["keys"], c["key"], c["lookup"]) for f in FORMATS for c in f["cases"]]


class OneRow:
    """An AsyncSession that answers each query with one row and keeps the SQL it got."""

    def __init__(self, row: dict[str, Any] | None) -> None:
        self.row = None if row is None else SimpleNamespace(**row)
        self.sql: list[str] = []

    async def execute(self, query: Any) -> Any:
        self.sql.append(str(query.compile()))
        return SimpleNamespace(first=lambda: self.row)


def row(**change: Any) -> dict[str, Any]:
    base = {
        "id": "k1",
        "tenant_id": "t1",
        "user_id": "u1",
        "hash": hashlib.sha256(KEY.encode()).hexdigest(),
        "scopes": ["notes.read"],
        "expires_at": None,
        "revoked_at": None,
    }
    return {**base, **change}


async def check(db: OneRow, key: str = KEY, **options: Any) -> ApiKeyActor | None:
    return await verify_api_key(cast(AsyncSession, db), key, now=NOW, **options)


async def test_a_malformed_key_is_refused_before_any_query() -> None:
    db = OneRow(row())
    assert await check(db, "lw_short") is None
    assert await check(db, "xx_" + "a" * 44) is None
    assert db.sql == []


async def test_a_live_key_gives_the_actor_on_the_named_table() -> None:
    db = OneRow(row())
    actor = await check(db, table="app_keys")
    assert actor == ApiKeyActor(
        user_id="u1", tenant_id="t1", via="api-key", scopes=("notes.read",), key_id="k1"
    )
    assert "app_keys" in db.sql[0]


async def test_a_wrong_hash_a_revoked_or_an_expired_key_gives_none() -> None:
    assert await check(OneRow(row(hash="0" * 64))) is None
    assert await check(OneRow(row(revoked_at=NOW))) is None
    assert await check(OneRow(row(expires_at=NOW))) is None
    assert await check(OneRow(row(expires_at=NOW + timedelta(seconds=1)))) is not None
    assert await check(OneRow(None)) is None


@pytest.mark.parametrize(("keys", "key", "lookup"), VECTORS)
def test_reads_the_lookup_part_of_each_drift_vector_as_the_ts_api_module(
    keys: dict[str, Any], key: str, lookup: str | None
) -> None:
    assert ApiKeyFormat.from_config(keys).lookup(key) == lookup


async def test_finds_a_key_of_a_custom_format_by_its_lookup_part() -> None:
    custom = next(f for f in FORMATS if f["name"] == "custom fields")
    key = custom["cases"][0]["key"]
    db = OneRow(row(hash=hashlib.sha256(key.encode()).hexdigest()))
    actor = await check(db, key, key_format=ApiKeyFormat.from_config(custom["keys"]))
    assert actor is not None
    assert actor.key_id == "k1"
