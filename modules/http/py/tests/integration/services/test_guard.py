"""ForwardGuard.require reads the leaves through the session of the route."""

import base64
import json
import uuid
from collections.abc import Iterator
from pathlib import Path
from typing import Annotated

import httpx
import pytest
import sqlalchemy as sa
from fastapi import Depends, FastAPI
from launchwright.db.testing.sessions import SyncSessions
from launchwright.http import ForwardActor, install_errors, sign_actor
from launchwright.http.services.guard import ForwardGuard
from launchwright.rbac import OWNER_ROLE_ID, RbacTables
from launchwright.testing import FakeClock
from sqlalchemy import orm

FIXTURES = Path(__file__).resolve().parents[4] / "fixtures"
KEY: str = json.loads((FIXTURES / "golden/forward/actor-signature.json").read_text())["key"]
TENANT = "0190f0f0-0000-7000-8000-00000000000a"
READER = "0190f0f0-0000-7000-8000-0000000000e1"
TARGET = "/api/reports/q"


@pytest.fixture
def tables(sync_db: SyncSessions) -> RbacTables:
    """The rbac tables and their rows, in the open transaction of ``sync_db`` only."""
    suffix = uuid.uuid4().hex[:8]
    keys = ("roles", "role_permissions", "user_roles")
    named = RbacTables.named({key: f"lwrbac_{key}_{suffix}" for key in keys})
    s = sync_db()
    named.roles.metadata.create_all(s.connection())
    roles = [
        {"id": OWNER_ROLE_ID, "tenant_id": None, "slug": "owner"},
        {"id": READER, "tenant_id": TENANT, "slug": "reader"},
    ]
    s.execute(sa.insert(named.roles), roles)
    grants = [{"role_id": READER, "permission": "reports.read"}]
    s.execute(sa.insert(named.role_permissions), grants)
    assignments = [("boss", OWNER_ROLE_ID, None), ("u1", READER, TENANT)]
    rows = [
        {"id": str(uuid.uuid4()), "user_id": user, "role_id": role, "tenant_id": tenant}
        for user, role, tenant in assignments
    ]
    s.execute(sa.insert(named.user_roles), rows)
    s.commit()
    return named


@pytest.fixture
def app(sync_db: SyncSessions, tables: RbacTables) -> FastAPI:
    clock = FakeClock()
    guard = ForwardGuard(KEY, clock, tables=tables)

    def get_db() -> Iterator[orm.Session]:
        with sync_db() as s:
            yield s

    fastapi = install_errors(FastAPI())
    fastapi.state.clock = clock
    holds = guard.require("reports.read", get_db)

    @fastapi.post("/api/reports/{name}")
    def export(name: str, actor: Annotated[ForwardActor, Depends(holds)]) -> dict[str, str]:
        return {"name": name, "by": actor.user_id}

    return fastapi


def signed(app: FastAPI, data: dict[str, object], *, version: str = "v1") -> dict[str, str]:
    actor = base64.urlsafe_b64encode(json.dumps(data).encode()).decode().rstrip("=")
    at = int(app.state.clock.timestamp())
    signature = sign_actor(KEY, "POST", TARGET, actor, at, version=version)
    return {"x-lw-actor": actor, "x-lw-actor-sig": signature}


async def post(app: FastAPI, headers: dict[str, str]) -> tuple[int, object]:
    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as c:
        res = await c.post(TARGET, headers=headers)
    body = res.json()
    return res.status_code, body if res.status_code == 200 else body["error"]["code"]


def actor(user: str, **more: object) -> dict[str, object]:
    return {"userId": user, "sessionId": "s1", "tenantId": TENANT, **more}


async def test_lets_an_owner_through(app: FastAPI) -> None:
    assert await post(app, signed(app, actor("boss"))) == (200, {"name": "q", "by": "boss"})


async def test_lets_a_user_with_the_leaf_of_the_open_transaction_through(app: FastAPI) -> None:
    assert await post(app, signed(app, actor("u1"))) == (200, {"name": "q", "by": "u1"})


async def test_answers_403_for_a_user_without_the_leaf(app: FastAPI) -> None:
    assert await post(app, signed(app, actor("nobody"))) == (403, "rbac.forbidden")


async def test_answers_401_for_a_bad_signature(app: FastAPI) -> None:
    headers = signed(app, actor("boss"))
    headers["x-lw-actor"] = signed(app, actor("u1"))["x-lw-actor"]
    assert await post(app, headers) == (401, "http.actor.signature")


async def test_answers_403_for_a_key_without_the_scope(app: FastAPI) -> None:
    key = actor("u1", via="api-key", scopes=["reports.write"])
    assert await post(app, signed(app, key, version="v2")) == (403, "http.scope.missing")


async def test_lets_a_key_with_the_scope_through(app: FastAPI) -> None:
    key = actor("u1", via="api-key", scopes=["reports.read"])
    assert await post(app, signed(app, key, version="v2")) == (200, {"name": "q", "by": "u1"})
