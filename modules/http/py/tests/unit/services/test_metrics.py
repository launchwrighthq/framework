from collections.abc import AsyncIterator

import httpx
import pytest
from dishka import AsyncContainer
from fastapi import FastAPI
from launchwright.http import REQUESTS_METRIC, HttpProvider, create_app, install_metrics
from launchwright.kernel import make_container
from launchwright.observe import FakeMetricsDriver, MetricsManager, ObserveProvider


def client(app: FastAPI) -> httpx.AsyncClient:
    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    return httpx.AsyncClient(transport=transport, base_url="http://testserver")


def add_routes(app: FastAPI) -> FastAPI:
    @app.get("/users/{user_id}")
    async def user(user_id: str) -> dict[str, str]:
        return {"id": user_id}

    @app.post("/boom")
    async def boom() -> None:
        raise RuntimeError("boom")

    return app


async def counts(driver: FakeMetricsDriver) -> list[tuple[str, dict[str, str], float]]:
    await driver.flush()
    return sorted(
        ((s.name, s.tags, s.value) for s in driver.series if s.name == REQUESTS_METRIC),
        key=lambda row: sorted(row[1].items()),
    )


@pytest.fixture
async def observed() -> AsyncIterator[AsyncContainer]:
    settings = {"observe": {"metrics": {"default": "fake"}}}
    container = make_container([HttpProvider(), ObserveProvider()], settings, announce=False)
    yield container
    await container.close()


@pytest.fixture
async def plain() -> AsyncIterator[AsyncContainer]:
    container = make_container([HttpProvider()], {}, announce=False)
    yield container
    await container.close()


async def test_counts_each_request_of_a_container_app_with_observe(
    observed: AsyncContainer,
) -> None:
    container = observed
    app = add_routes(create_app(container))
    async with client(app) as c:
        await c.get("/users/7")
        await c.get("/users/8")
        await c.get("/nowhere")
    driver = (await container.get(MetricsManager)).driver()
    assert isinstance(driver, FakeMetricsDriver)
    assert await counts(driver) == [
        (REQUESTS_METRIC, {"method": "GET", "route": "/users/:user_id", "status_class": "2xx"}, 2),
        (REQUESTS_METRIC, {"method": "GET", "route": "unmatched", "status_class": "4xx"}, 1),
    ]


async def test_answers_a_container_app_without_observe(plain: AsyncContainer) -> None:
    app = add_routes(create_app(plain))
    async with client(app) as c:
        res = await c.get("/users/7")
    assert (res.status_code, res.json()) == (200, {"id": "7"})


async def test_counts_an_exception_with_no_answer_as_5xx() -> None:
    driver = FakeMetricsDriver()
    app = add_routes(FastAPI())
    install_metrics(app, lambda: driver)
    async with client(app) as c:
        res = await c.post("/boom")
    assert res.status_code == 500
    assert await counts(driver) == [
        (REQUESTS_METRIC, {"method": "POST", "route": "/boom", "status_class": "5xx"}, 1),
    ]
