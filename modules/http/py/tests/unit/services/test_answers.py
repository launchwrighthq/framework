import logging

import httpx
import pytest
from fastapi import FastAPI
from launchwright.http import HttpError, install_errors
from launchwright.kernel import LaunchwrightError

SECRET = "token-value-that-must-not-reach-the-log"


def build() -> FastAPI:
    app = install_errors(FastAPI())

    @app.get("/teapot")
    async def teapot() -> None:
        raise HttpError(418, "test.teapot", "I am a teapot", headers={"x-why": "tea"})

    @app.get("/count")
    async def count(n: int) -> dict[str, int]:
        return {"n": n}

    @app.get("/broken")
    async def broken() -> None:
        raise LaunchwrightError("test.broken", f"failed with {SECRET}")

    return app


def client(app: FastAPI) -> httpx.AsyncClient:
    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    return httpx.AsyncClient(transport=transport, base_url="http://testserver")


async def test_answers_an_http_error_with_its_status_code_and_headers() -> None:
    async with client(build()) as c:
        res = await c.get("/teapot")
    assert (res.status_code, res.headers["x-why"]) == (418, "tea")
    assert res.json() == {"error": {"code": "test.teapot", "message": "I am a teapot"}}


async def test_answers_invalid_input_with_400_and_the_issues() -> None:
    async with client(build()) as c:
        res = await c.get("/count?n=many")
    error = res.json()["error"]
    assert (res.status_code, error["code"]) == (400, "http.body.invalid")
    assert [issue["path"] for issue in error["issues"]] == ["query.n"]


async def test_answers_500_and_logs_the_code_without_the_message(
    caplog: pytest.LogCaptureFixture,
) -> None:
    with caplog.at_level(logging.ERROR, logger="launchwright.http"):
        async with client(build()) as c:
            res = await c.get("/broken")
    assert res.status_code == 500
    assert res.json() == {"error": {"code": "http.internal", "message": "Internal server error"}}
    [record] = [r for r in caplog.records if r.name == "launchwright.http"]
    assert (record.getMessage(), getattr(record, "code", None)) == (
        "http.request.failed",
        "test.broken",
    )
    assert SECRET not in caplog.text
