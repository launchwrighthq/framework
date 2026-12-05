import base64
import json
from datetime import UTC, datetime
from pathlib import Path
from typing import Annotated, Any

import httpx
import pytest
from dishka import Provider as DishkaProvider
from dishka import Scope, provide
from fastapi import Depends, FastAPI
from launchwright.http import ForwardActor, HttpProvider, create_app, install_errors, sign_actor
from launchwright.http.services.actor import current_actor, require
from launchwright.kernel import Clock, LaunchwrightError, make_container
from launchwright.rbac import Permissions, RbacReader
from launchwright.testing import FakeClock

FIXTURES = Path(__file__).resolve().parents[4] / "fixtures"
VECTOR = json.loads((FIXTURES / "golden/forward/actor-signature.json").read_text())
KEY: str = VECTOR["key"]
USER = {"userId": "u1", "sessionId": "s1", "tenantId": "t1"}


class GrantsReader(RbacReader):
    """An ``RbacReader`` over a map of (user, tenant) to leaves, with the real ``can``."""

    def __init__(self, grants: dict[tuple[str, str | None], frozenset[str]]) -> None:
        self.grants = grants

    async def permissions_of(self, user_id: str, tenant_id: str | None = None) -> Permissions:
        return Permissions(self.grants.get((user_id, tenant_id), frozenset()))


class Fakes(DishkaProvider):
    def __init__(self, clock: FakeClock, reader: RbacReader) -> None:
        super().__init__()
        self.fake_clock = clock
        self.fake_reader = reader

    @provide(scope=Scope.APP)
    def clock(self) -> Clock:
        return self.fake_clock

    @provide(scope=Scope.REQUEST)
    def reader(self) -> RbacReader:
        return self.fake_reader


def build(
    clock: FakeClock, *, forward: bool = True, section: dict[str, object] | None = None
) -> FastAPI:
    grants = {("u1", "t1"): frozenset({"reports.export"})}
    settings: dict[str, object] = {"http": {"forward": {"key": KEY}}} if forward else {}
    if section is not None:
        settings = {"http": {"forward": section}}
    container = make_container([HttpProvider(), Fakes(clock, GrantsReader(grants))], settings)
    app = install_errors(create_app(container))

    @app.get("/api/me")
    async def me(actor: Annotated[ForwardActor, Depends(current_actor)]) -> dict[str, object]:
        return {"user": actor.user_id, "session": actor.session_id, "tenant": actor.tenant_id}

    @app.post("/api/reports")
    async def reports(actor: Annotated[ForwardActor, Depends(current_actor)]) -> dict[str, object]:
        return {"userId": actor.user_id, "sessionId": actor.session_id, "tenantId": actor.tenant_id}

    @app.post("/api/reports/{name}")
    async def export(
        name: str, actor: Annotated[ForwardActor, Depends(require("reports.export"))]
    ) -> dict[str, str]:
        return {"name": name, "by": actor.user_id}

    return app


def signed(clock: FakeClock, method: str, target: str, data: object = USER) -> dict[str, str]:
    actor = base64.urlsafe_b64encode(json.dumps(data).encode()).decode().rstrip("=")
    at = int(clock.timestamp())
    return {"x-lw-actor": actor, "x-lw-actor-sig": sign_actor(KEY, method, target, actor, at)}


def client(app: FastAPI) -> httpx.AsyncClient:
    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    return httpx.AsyncClient(transport=transport, base_url="http://testserver")


async def test_gives_the_signed_actor_to_the_route() -> None:
    clock = FakeClock()
    async with client(build(clock)) as c:
        res = await c.get("/api/me?x=1", headers=signed(clock, "GET", "/api/me?x=1"))
    assert (res.status_code, res.json()) == (200, {"user": "u1", "session": "s1", "tenant": "t1"})


@pytest.mark.parametrize("case", VECTOR["cases"], ids=lambda case: case["name"])
async def test_gives_the_actor_of_the_shared_vector_that_node_signs(case: dict[str, Any]) -> None:
    clock = FakeClock(datetime.fromtimestamp(VECTOR["t"], UTC).isoformat())
    headers = {"x-lw-actor": case["header"], "x-lw-actor-sig": case["signature"]}
    async with client(build(clock)) as c:
        res = await c.request(VECTOR["method"], VECTOR["path"], headers=headers)
    assert (res.status_code, res.json()) == (200, case["actor"])


async def test_answers_401_for_a_request_with_no_signed_actor() -> None:
    async with client(build(FakeClock())) as c:
        res = await c.get("/api/me")
    assert (res.status_code, res.json()["error"]["code"]) == (401, "http.actor.missing")


async def test_answers_401_for_a_forged_actor_header() -> None:
    clock = FakeClock()
    headers = signed(clock, "GET", "/api/me")
    headers["x-lw-actor"] = signed(clock, "GET", "/api/me", {**USER, "userId": "u2"})["x-lw-actor"]
    async with client(build(clock)) as c:
        res = await c.get("/api/me", headers=headers)
    assert (res.status_code, res.json()["error"]["code"]) == (401, "http.actor.signature")


async def test_answers_401_for_a_signature_older_than_thirty_seconds() -> None:
    clock = FakeClock()
    headers = signed(clock, "GET", "/api/me")
    await clock.advance(31)
    async with client(build(clock)) as c:
        res = await c.get("/api/me", headers=headers)
    assert (res.status_code, res.json()["error"]["code"]) == (401, "http.actor.expired")


async def test_checks_the_signature_over_the_path_as_sent() -> None:
    clock = FakeClock()
    async with client(build(clock)) as c:
        res = await c.get("/api/me", headers=signed(clock, "GET", "/api/me?x=1"))
    assert (res.status_code, res.json()["error"]["code"]) == (401, "http.actor.signature")


async def test_require_lets_an_actor_with_the_permission_through() -> None:
    clock = FakeClock()
    target = "/api/reports/q%203"
    async with client(build(clock)) as c:
        res = await c.post(target, headers=signed(clock, "POST", target))
    assert (res.status_code, res.json()) == (200, {"name": "q 3", "by": "u1"})


async def test_require_answers_403_for_an_actor_without_the_permission() -> None:
    clock = FakeClock()
    other = {**USER, "tenantId": "t2"}
    async with client(build(clock)) as c:
        res = await c.post("/api/reports/q", headers=signed(clock, "POST", "/api/reports/q", other))
    assert (res.status_code, res.json()["error"]["code"]) == (403, "rbac.forbidden")


async def test_require_answers_401_before_it_reads_the_permission() -> None:
    async with client(build(FakeClock())) as c:
        res = await c.post("/api/reports/q")
    assert (res.status_code, res.json()["error"]["code"]) == (401, "http.actor.missing")


def test_require_refuses_a_permission_that_is_not_a_leaf() -> None:
    with pytest.raises(LaunchwrightError) as caught:
        require("Reports")
    assert caught.value.code == "rbac.permission.malformed"


async def test_answers_500_when_the_forward_key_is_not_set() -> None:
    clock = FakeClock()
    async with client(build(clock, forward=False)) as c:
        res = await c.get("/api/me", headers=signed(clock, "GET", "/api/me"))
    assert (res.status_code, res.json()["error"]["code"]) == (500, "http.internal")


def key_signed(
    clock: FakeClock, target: str, scopes: list[str], tenant: str = "t1"
) -> dict[str, str]:
    data = {"userId": "u1", "sessionId": None, "tenantId": tenant, "via": "api-key"}
    encoded = json.dumps({**data, "scopes": scopes}).encode()
    actor = base64.urlsafe_b64encode(encoded).decode().rstrip("=")
    signature = sign_actor(KEY, "POST", target, actor, int(clock.timestamp()), version="v2")
    return {"x-lw-actor": actor, "x-lw-actor-sig": signature}


async def test_require_lets_a_key_with_the_scope_and_the_permission_through() -> None:
    clock = FakeClock()
    headers = key_signed(clock, "/api/reports/q", ["reports.export"])
    async with client(build(clock)) as c:
        res = await c.post("/api/reports/q", headers=headers)
    assert (res.status_code, res.json()) == (200, {"name": "q", "by": "u1"})


async def test_require_answers_403_for_a_key_without_the_scope() -> None:
    clock = FakeClock()
    headers = key_signed(clock, "/api/reports/q", ["reports.read"])
    async with client(build(clock)) as c:
        res = await c.post("/api/reports/q", headers=headers)
    assert (res.status_code, res.json()["error"]["code"]) == (403, "http.scope.missing")


async def test_require_checks_rbac_for_a_key_with_the_scope() -> None:
    clock = FakeClock()
    headers = key_signed(clock, "/api/reports/q", ["reports.export"], tenant="t2")
    async with client(build(clock)) as c:
        res = await c.post("/api/reports/q", headers=headers)
    assert (res.status_code, res.json()["error"]["code"]) == (403, "rbac.forbidden")


async def test_fails_with_the_key_code_when_the_forward_key_is_unset(
    caplog: pytest.LogCaptureFixture,
) -> None:
    clock = FakeClock()
    app = build(clock, section={"targets": {"api.serve": "http://127.0.0.1:1"}})
    async with client(app) as c:
        res = await c.post("/api/reports/q", headers=signed(clock, "POST", "/api/reports/q"))
    assert (res.status_code, res.json()["error"]["code"]) == (500, "http.internal")
    failed = [r for r in caplog.records if r.getMessage() == "http.request.failed"]
    assert [getattr(r, "code", None) for r in failed] == ["http.forward.key"]
