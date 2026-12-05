"""``GET <http.health.path>``: the kernel health checks, as the health route of the TS ``http``.

200 when every check passes and the app runs, 503 during the drain or after a failed check. The
route is public, so the body names each check with its result and never the detail of a failed
check. The results are kept for ``http.health.cacheMs``, and calls at the same time share one
run. The lifecycle state is read on each call.
"""

from __future__ import annotations

import asyncio
from typing import Any

from dishka import AsyncContainer
from fastapi.responses import JSONResponse
from launchwright.http.settings import HealthSettings, HttpSettings
from launchwright.kernel import Clock, HealthRegistry, HealthResult, Lifecycle, Stamp
from starlette.types import ASGIApp, Receive, Send
from starlette.types import Scope as AsgiScope

type Results = dict[str, HealthResult]


class HealthMiddleware:
    """Answers the health path before the request scope opens. Other requests pass through."""

    def __init__(
        self, app: ASGIApp, container: AsyncContainer, settings: HttpSettings | None = None
    ) -> None:
        self.app = app
        self.container = container
        self.settings = settings.health if settings is not None else None
        self.cached: tuple[float, asyncio.Task[Results]] | None = None

    async def _settings(self) -> HealthSettings:
        if self.settings is None:
            self.settings = (await self.container.get(HttpSettings)).health
        return self.settings

    async def _results(self, cache_ms: int) -> Results:
        now_ms = (await self.container.get(Clock)).timestamp() * 1000
        if self.cached is None or now_ms - self.cached[0] >= cache_ms:
            registry = await self.container.get(HealthRegistry)
            self.cached = (now_ms, asyncio.ensure_future(registry.run()))
        run = self.cached[1]
        try:
            return await asyncio.shield(run)
        except Exception:
            # A failed run is not kept, so the next call runs the checks again.
            if self.cached is not None and self.cached[1] is run:
                self.cached = None
            raise

    async def answer(self) -> JSONResponse:
        """The health answer: ``ok``, ``state``, ``version``, ``release`` and ``checks``."""
        results = await self._results((await self._settings()).cache_ms)
        state = (await self.container.get(Lifecycle)).state
        stamp = await self.container.get(Stamp)
        ok = state == "running" and all(r.ok for r in results.values())
        body: dict[str, Any] = {
            "ok": ok,
            "state": state,
            "version": stamp.version,
            "release": stamp.release,
            "checks": {name: r.ok for name, r in results.items()},
        }
        headers = {"cache-control": "no-store"}
        return JSONResponse(body, status_code=200 if ok else 503, headers=headers)

    async def __call__(self, scope: AsgiScope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and scope["method"] == "GET":
            settings = await self._settings()
            if settings.enabled and scope["path"] == settings.path:
                await (await self.answer())(scope, receive, send)
                return
        await self.app(scope, receive, send)
