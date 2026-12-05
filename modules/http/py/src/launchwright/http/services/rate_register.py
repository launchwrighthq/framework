"""The rate register: the inline rates of a FastAPI app that count in a ``RateStore``.

``create_app`` reads it when the app starts, before it serves. A deployed app refuses a register
that counts in the memory of one process, because each replica then has its own count. The TS
``checkRateRegister`` applies the same rule and the same allow entry ``http.rate.memory``.
"""

from collections.abc import Iterator, Sequence
from dataclasses import dataclass
from typing import Any

from dishka import AsyncContainer
from fastapi import FastAPI
from fastapi.routing import APIRoute
from launchwright.http.services.rate import RateStore, inline_rate_of
from launchwright.kernel import BootContext, BootError


@dataclass(frozen=True)
class RegisteredRate:
    """One inline rate such as ``60/min``, the route that mounts it, and its own store."""

    spec: str
    route: str
    store: RateStore | None = None


def _calls(dependant: Any) -> Iterator[Any]:
    yield dependant.call
    for sub in dependant.dependencies:
        yield from _calls(sub)


def _api_routes(routes: Sequence[Any]) -> Iterator[tuple[APIRoute, list[Any]]]:
    """Each ``APIRoute`` with the dependencies that the routers around it add.

    FastAPI 0.162 keeps an included router as one route that holds ``original_router`` and the
    ``include_context`` of the include, so the walk goes into it. A dependency can show twice,
    which gives the check the same answer.
    """
    for route in routes:
        if isinstance(route, APIRoute):
            yield route, []
            continue
        inner = getattr(route, "original_router", None)
        if inner is None:
            continue
        context = getattr(route, "include_context", None)
        added = [*getattr(context, "dependencies", []), *getattr(inner, "dependencies", [])]
        for api_route, outer in _api_routes(inner.routes):
            yield api_route, [*added, *outer]


def rate_register(app: FastAPI) -> list[RegisteredRate]:
    """Every ``rate_limit`` dependency of the routes of ``app``, router and app ones included."""
    out: list[RegisteredRate] = []
    for route, outer in _api_routes(app.routes):
        calls = [*(d.dependency for d in outer), *_calls(route.dependant)]
        for call in calls:
            rate = inline_rate_of(call)
            if rate is not None:
                out.append(RegisteredRate(rate.spec, route.name, rate.store))
    return out


async def check_rate_register(app: FastAPI, container: AsyncContainer) -> None:
    """Raise ``BootError('kernel.driver.local')`` for an inline rate in a store with ``local``
    in a deployed environment, unless ``kernel.allowLocalDrivers`` holds ``http.rate.memory``.
    An entry without its own store reads the ``RateStore`` of the container."""
    register = rate_register(app)
    if not register:
        return
    boot = await container.get(BootContext)
    if boot.allows_driver("http.rate", "memory"):
        return
    for entry in register:
        # An empty MemoryRateStore is falsy (it has __len__), so the test is against None.
        store = entry.store
        if store is None:
            store = await container.get(RateStore)
        if getattr(store, "local", False) is True:
            raise BootError(
                "kernel.driver.local",
                f"route '{entry.route}' has the inline rate limit {entry.spec}, which counts in"
                f" the memory of one process in the deployed environment '{boot.env}'; bind"
                " RateStore to a shared store, or add 'http.rate.memory' to"
                " kernel.allowLocalDrivers",
                module="http",
                key="ratelimit.store",
                env_file=boot.settings.env_file,
                context={"route": entry.route, "spec": entry.spec},
            )
