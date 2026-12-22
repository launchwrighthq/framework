"""The broker HTTP app (FastAPI). Every ``/v1`` route takes ``Authorization: Bearer <token>``.

Every token refusal answers 401 with the same body, so a caller cannot tell an unknown host from
a bad secret or a released host. A call that the host does not hold, and an overlay code that is
not the target code of the host, answer 409. A reported
output or a written-back blob whose size or sha256 differs answers 422.
"""

from __future__ import annotations

import logging
from typing import Annotated

from dishka import AsyncContainer
from fastapi import FastAPI, Header, Query, Request
from fastapi.responses import JSONResponse
from launchwright.kernel import LaunchwrightError

from .broker import Broker
from .tokens import TokenRefused
from .wire import (
    AGENT_VERSION_HEADER,
    Ack,
    BeatBody,
    BeatReply,
    ClaimBody,
    ClaimReply,
    DoneBody,
    FailBody,
    OverlayReply,
    RegisterBody,
    RegisterReply,
    WeightAbortBody,
    WeightBody,
    WeightCommitBody,
    WeightCommitReply,
    WeightReply,
    WeightUploadBody,
    WeightUploadReply,
)

log = logging.getLogger("launchwright.gpu.broker")

STATUS = {
    "gpu.token.refused": 401,
    "gpu.broker.service": 403,
    "gpu.broker.weight": 404,
    "gpu.broker.weight_stored": 409,
    "gpu.broker.weight_too_large": 413,
    "gpu.broker.weight_upload": 422,
    "gpu.call.output_invalid": 422,
    "gpu.overlay.code": 409,
    "gpu.overlay.missing": 404,
    "queue.job.state": 409,
}


#: The ``Authorization`` header. At module level, so FastAPI resolves the postponed annotation.
Auth = Annotated[str | None, Header()]
#: The version of the agent. An agent that takes no service settings sends none.
AgentVersion = Annotated[str | None, Header(alias=AGENT_VERSION_HEADER)]
#: A content-hash half of a ``gpu-image`` tag, and a target name, in the overlay query.
CodeQuery = Annotated[str, Query(pattern=r"^[0-9a-f]{12}$")]
TargetQuery = Annotated[str, Query(pattern=r"^[a-z0-9][a-z0-9-]{0,62}$")]


def bearer(authorization: str | None) -> str:
    if authorization is None or not authorization.startswith("Bearer "):
        raise TokenRefused("no bearer token")
    return authorization.removeprefix("Bearer ").strip()


def create_broker_app(container: AsyncContainer, *, app: FastAPI | None = None) -> FastAPI:
    """The broker routes on ``app`` (a new FastAPI app by default). ``Broker`` comes from
    ``container``, which ``make_container`` built with ``GpuModuleProvider``."""
    api = app or FastAPI(title="launchwright gpu broker", docs_url=None, redoc_url=None)

    @api.exception_handler(LaunchwrightError)
    async def _error(request: Request, error: LaunchwrightError) -> JSONResponse:
        status = STATUS.get(error.code, 500)
        if status == 401:
            log.warning("broker token refused", extra={"reason": error.context.get("reason")})
            return JSONResponse({"error": "unauthorized"}, status_code=401)
        if status == 500:
            log.error("broker error", extra={"code": error.code})
            return JSONResponse({"error": "internal"}, status_code=500)
        return JSONResponse({"error": error.code}, status_code=status)

    async def broker() -> Broker:
        return await container.get(Broker)

    @api.get("/healthz")
    async def healthz() -> Ack:
        return Ack()

    @api.post("/v1/hosts/register")
    async def register(
        body: RegisterBody, authorization: Auth = None, agent: AgentVersion = None
    ) -> RegisterReply:
        return await (await broker()).register(
            bearer(authorization), body.code, services=body.services, agent=agent
        )

    @api.post("/v1/hosts/beat")
    async def beat(
        body: BeatBody, authorization: Auth = None, agent: AgentVersion = None
    ) -> BeatReply:
        return await (await broker()).beat(
            bearer(authorization),
            body.busy,
            body.code,
            vram_total_mb=body.vram_total_mb,
            vram_free_mb=body.vram_free_mb,
            services=body.services,
            agent=agent,
        )

    @api.post("/v1/calls/claim")
    async def claim(body: ClaimBody, authorization: Auth = None) -> ClaimReply:
        calls = await (await broker()).claim(bearer(authorization), body.services, body.limit)
        return ClaimReply(calls=calls)

    @api.post("/v1/calls/{call_id}/renew")
    async def renew(call_id: str, authorization: Auth = None) -> Ack:
        await (await broker()).renew(bearer(authorization), call_id)
        return Ack()

    @api.post("/v1/calls/{call_id}/done")
    async def done(call_id: str, body: DoneBody, authorization: Auth = None) -> Ack:
        await (await broker()).done(
            bearer(authorization), call_id, body.service, body.seconds, body.outputs
        )
        return Ack()

    @api.post("/v1/calls/{call_id}/fail")
    async def fail(call_id: str, body: FailBody, authorization: Auth = None) -> Ack:
        await (await broker()).fail(bearer(authorization), call_id, body.error, body.retry)
        return Ack()

    @api.post("/v1/weights/url")
    async def weight_url(body: WeightBody, authorization: Auth = None) -> WeightReply:
        return await (await broker()).weight_url(bearer(authorization), body.sha256)

    @api.get("/v1/overlay")
    async def overlay(
        code: CodeQuery, target: TargetQuery, authorization: Auth = None
    ) -> OverlayReply:
        return await (await broker()).overlay_url(bearer(authorization), code, target)

    @api.post("/v1/weights/upload")
    async def weight_upload(
        body: WeightUploadBody, authorization: Auth = None
    ) -> WeightUploadReply:
        return await (await broker()).weight_upload(bearer(authorization), body)

    @api.post("/v1/weights/commit")
    async def weight_commit(
        body: WeightCommitBody, authorization: Auth = None
    ) -> WeightCommitReply:
        return await (await broker()).weight_commit(bearer(authorization), body)

    @api.post("/v1/weights/abort")
    async def weight_abort(body: WeightAbortBody, authorization: Auth = None) -> Ack:
        await (await broker()).weight_abort(bearer(authorization), body)
        return Ack()

    return api
