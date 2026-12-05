import base64
import json
from pathlib import Path
from typing import Annotated

import httpx
import pytest
from fastapi import Depends, FastAPI
from launchwright.http import (
    FORWARD_KEY_MIN,
    ForwardActor,
    ForwardGuard,
    HttpSettings,
    install_errors,
    sign_actor,
)
from launchwright.kernel import LaunchwrightError
from launchwright.testing import FakeClock

FIXTURES = Path(__file__).resolve().parents[4] / "fixtures"
VECTOR = json.loads((FIXTURES / "golden/forward/actor-signature.json").read_text())
KEY: str = VECTOR["key"]
USER = {"userId": "u1", "sessionId": "s1", "tenantId": "t1"}


def signed(clock: FakeClock, method: str, target: str) -> dict[str, str]:
    actor = base64.urlsafe_b64encode(json.dumps(USER).encode()).decode().rstrip("=")
    at = int(clock.timestamp())
    return {"x-lw-actor": actor, "x-lw-actor-sig": sign_actor(KEY, method, target, actor, at)}


def client(app: FastAPI) -> httpx.AsyncClient:
    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    return httpx.AsyncClient(transport=transport, base_url="http://testserver")


def build(guard: ForwardGuard) -> FastAPI:
    app = install_errors(FastAPI())

    @app.get("/api/me")
    def me(actor: Annotated[ForwardActor, Depends(guard.actor)]) -> dict[str, object]:
        return {"user": actor.user_id, "tenant": actor.tenant_id}

    return app


async def test_actor_gives_the_signed_actor_to_a_sync_route() -> None:
    clock = FakeClock()
    async with client(build(ForwardGuard(KEY, clock))) as c:
        res = await c.get("/api/me?x=1", headers=signed(clock, "GET", "/api/me?x=1"))
    assert (res.status_code, res.json()) == (200, {"user": "u1", "tenant": "t1"})


async def test_actor_answers_401_for_a_signature_over_another_path() -> None:
    clock = FakeClock()
    async with client(build(ForwardGuard(KEY, clock))) as c:
        res = await c.get("/api/me", headers=signed(clock, "GET", "/api/other"))
    assert (res.status_code, res.json()["error"]["code"]) == (401, "http.actor.signature")


def test_refuses_a_key_shorter_than_the_minimum() -> None:
    with pytest.raises(LaunchwrightError) as caught:
        ForwardGuard("k" * (FORWARD_KEY_MIN - 1), FakeClock())
    assert caught.value.code == "http.forward.key"


def test_from_settings_refuses_a_forward_section_with_no_key() -> None:
    settings = HttpSettings.model_validate({"forward": {"targets": {}}})
    with pytest.raises(LaunchwrightError) as caught:
        ForwardGuard.from_settings(settings, FakeClock())
    assert caught.value.code == "http.forward.key"
    assert "give this process the forward key in its env slice" in caught.value.message


def test_from_settings_refuses_settings_with_no_forward_section() -> None:
    with pytest.raises(LaunchwrightError) as caught:
        ForwardGuard.from_settings(HttpSettings(), FakeClock())
    assert caught.value.code == "http.forward.unconfigured"


async def test_from_settings_verifies_with_the_key_of_the_forward_section() -> None:
    clock = FakeClock()
    guard = ForwardGuard.from_settings(
        HttpSettings.model_validate({"forward": {"key": KEY}}), clock
    )
    async with client(build(guard)) as c:
        res = await c.get("/api/me", headers=signed(clock, "GET", "/api/me"))
    assert res.status_code == 200


def test_require_refuses_a_permission_that_is_not_a_leaf() -> None:
    with pytest.raises(LaunchwrightError) as caught:
        ForwardGuard(KEY, FakeClock()).require("Reports", lambda: None)
    assert caught.value.code == "rbac.permission.malformed"


def test_exports_the_guard_class_of_the_guard_module() -> None:
    import launchwright.http as package
    from launchwright.http.services import guard

    assert package.ForwardGuard is guard.ForwardGuard
    assert "ForwardGuard" in package.__all__
