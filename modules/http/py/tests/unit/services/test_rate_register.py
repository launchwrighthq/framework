import pytest
from dishka import Provider as DishkaProvider
from dishka import Scope, provide
from fastapi import APIRouter, Depends, FastAPI
from launchwright.http import (
    HttpProvider,
    MemoryRateStore,
    RateHit,
    RateStore,
    create_app,
    rate_limit,
    rate_register,
)
from launchwright.kernel import BootError, make_container

DEPLOYED = {"kernel": {"deployedEnvs": ["production"]}}


class SharedStore:
    """A store that another process shares: it has no ``local`` flag."""

    async def hit(self, key: str, window_ms: int, now_ms: int) -> RateHit:
        return RateHit(1, now_ms + window_ms)


class SharedStoreProvider(DishkaProvider):
    @provide(scope=Scope.APP)
    def store(self) -> RateStore:
        return SharedStore()


def deployed_app(settings: dict[str, object] | None = None, *, shared: bool = False) -> FastAPI:
    providers = [HttpProvider(), *([SharedStoreProvider()] if shared else [])]
    container = make_container(providers, settings or DEPLOYED, env_file=".env.production")
    return create_app(container)


async def start(app: FastAPI) -> None:
    async with app.router.lifespan_context(app):
        pass


def limited(app: FastAPI, spec: str = "5/min") -> None:
    @app.get("/limited", dependencies=[Depends(rate_limit(spec))])
    async def handler() -> str:
        return "ok"


async def test_refuses_a_route_rate_in_memory_at_start_in_a_deployed_app() -> None:
    app = deployed_app()
    limited(app)
    with pytest.raises(BootError) as e:
        await start(app)
    assert (e.value.code, e.value.key, e.value.env_file) == (
        "kernel.driver.local",
        "ratelimit.store",
        ".env.production",
    )
    assert "route 'handler' has the inline rate limit 5/min" in e.value.reason


async def test_refuses_a_router_rate_with_its_own_memory_store() -> None:
    app = deployed_app(shared=True)
    router = APIRouter(dependencies=[Depends(rate_limit("3/min", store=MemoryRateStore()))])

    @router.get("/own")
    async def own() -> str:
        return "ok"

    app.include_router(router)
    with pytest.raises(BootError) as e:
        await start(app)
    assert e.value.context == {"route": "own", "spec": "3/min"}


async def test_starts_with_a_shared_rate_store() -> None:
    app = deployed_app(shared=True)
    limited(app)
    await start(app)


async def test_starts_when_kernel_allow_local_drivers_names_http_rate_memory() -> None:
    app = deployed_app(
        {"kernel": {"deployedEnvs": ["production"], "allowLocalDrivers": ["http.rate.memory"]}}
    )
    limited(app)
    await start(app)


async def test_starts_a_deployed_app_without_inline_rates() -> None:
    app = deployed_app()

    @app.get("/plain")
    async def plain() -> str:
        return "ok"

    await start(app)


def test_lists_each_rate_limit_dependency_with_its_route() -> None:
    app = FastAPI()

    @app.get("/a", dependencies=[Depends(rate_limit("1/s"))])
    async def first(_: None = Depends(rate_limit("2/min"))) -> str:
        return "ok"

    assert sorted((r.route, r.spec) for r in rate_register(app)) == [
        ("first", "1/s"),
        ("first", "2/min"),
    ]
