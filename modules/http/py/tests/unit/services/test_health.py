from collections.abc import AsyncIterator, Callable
from typing import Any

import httpx
import pytest
from dishka import AsyncContainer
from launchwright.http import HttpProvider, create_app
from launchwright.kernel import BootContext, HealthResult, Lifecycle, Provider, make_container

STAMP = {
    "version": "1.4.0",
    "release": "1842-a1b2c3d",
    "commit": "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
    "builtAt": "2026-11-20T10:31:07Z",
}


class Checks(Provider):
    """Registers ``cache``, which passes and counts its runs, and ``db``, which answers
    ``db_ok`` with a detail that the route must not show."""

    name = "checks"

    def __init__(self) -> None:
        super().__init__()
        self.db_ok = True
        self.runs = 0

    def register(self, app: BootContext) -> None:
        app.health.register("cache", self.cache)
        app.health.register("db", self.db)

    async def cache(self) -> HealthResult:
        self.runs += 1
        return HealthResult(ok=True)

    async def db(self) -> HealthResult:
        return HealthResult(ok=self.db_ok, detail="connection refused")


type Build = Callable[[Checks, dict[str, Any]], tuple[httpx.AsyncClient, AsyncContainer]]


@pytest.fixture
async def build() -> AsyncIterator[Build]:
    """A client of a FastAPI app over a container with ``checks`` and section ``http.health``."""
    containers: list[AsyncContainer] = []

    def make(
        checks: Checks, health: dict[str, Any]
    ) -> tuple[httpx.AsyncClient, AsyncContainer]:
        settings = {"stamp": STAMP, "http": {"health": health}}
        container = make_container([HttpProvider(), checks], settings, announce=False)
        containers.append(container)
        transport = httpx.ASGITransport(app=create_app(container))
        client = httpx.AsyncClient(transport=transport, base_url="http://testserver")
        return client, container

    yield make
    for container in containers:
        await container.close()


async def test_answers_the_configured_path_with_the_registered_checks(build: Build) -> None:
    async with build(Checks(), {"path": "/healthz"})[0] as c:
        answer = await c.get("/healthz")
    assert answer.status_code == 200
    assert answer.headers["cache-control"] == "no-store"
    assert answer.json() == {
        "ok": True,
        "state": "running",
        "version": STAMP["version"],
        "release": STAMP["release"],
        "checks": {"cache": True, "db": True},
    }


async def test_answers_503_without_the_detail_of_a_failed_check(build: Build) -> None:
    checks = Checks()
    checks.db_ok = False
    async with build(checks, {})[0] as c:
        answer = await c.get("/health")
    assert answer.status_code == 503
    assert answer.json()["checks"] == {"cache": True, "db": False}
    assert "connection refused" not in answer.text


async def test_answers_503_while_the_app_drains(build: Build) -> None:
    client, container = build(Checks(), {})
    (await container.get(Lifecycle)).state = "draining"
    async with client as c:
        answer = await c.get("/health")
    assert (answer.status_code, answer.json()["state"]) == (503, "draining")


async def test_runs_the_checks_once_in_the_cache_window(build: Build) -> None:
    checks = Checks()
    async with build(checks, {"cacheMs": 60_000})[0] as c:
        statuses = [(await c.get("/health")).status_code for _ in range(3)]
    assert (statuses, checks.runs) == ([200, 200, 200], 1)


async def test_serves_no_health_route_when_it_is_off(build: Build) -> None:
    async with build(Checks(), {"enabled": False})[0] as c:
        assert (await c.get("/health")).status_code == 404
