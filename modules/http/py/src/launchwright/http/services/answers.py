"""Error answers in the body ``{"error": {"code": ..., "message": ...}}``, as on the TS side."""

import logging

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from launchwright.http.services.errors import HttpError
from launchwright.kernel import LaunchwrightError

log = logging.getLogger("launchwright.http")


def error_body(status: int, code: str, message: str, **fields: object) -> JSONResponse:
    """A JSON error answer. ``fields`` go next to ``code`` and ``message``."""
    return JSONResponse({"error": {"code": code, "message": message, **fields}}, status_code=status)


async def http_error_answer(request: Request, exc: Exception) -> JSONResponse:
    """Answers an ``HttpError`` with its status, code, message and headers."""
    if not isinstance(exc, HttpError):
        raise exc
    answer = error_body(exc.status, exc.code, exc.message)
    answer.headers.update(exc.headers)
    return answer


async def _invalid_input(request: Request, exc: Exception) -> JSONResponse:
    if not isinstance(exc, RequestValidationError):
        raise exc
    issues = [
        {"path": ".".join(str(p) for p in e.get("loc", ())), "message": e.get("msg", "")}
        for e in exc.errors()
    ]
    return error_body(400, "http.body.invalid", "the request input is invalid", issues=issues)


async def _internal(request: Request, exc: Exception) -> JSONResponse:
    code = exc.code if isinstance(exc, LaunchwrightError) else "http.internal"
    context = {"code": code, "error": type(exc).__name__, "method": request.method}
    log.error("http.request.failed", extra={**context, "path": request.url.path})
    return error_body(500, "http.internal", "Internal server error")


def install_errors(app: FastAPI) -> FastAPI:
    """Adds the error answers of the TS side to a FastAPI app.

    ``HttpError``: its status and code. A request validation failure: 400 ``http.body.invalid``
    with ``issues``. Any other exception: one ``http.request.failed`` log line with the error code
    and type, no message, and 500 ``http.internal``.
    """
    app.add_exception_handler(HttpError, http_error_answer)
    app.add_exception_handler(RequestValidationError, _invalid_input)
    app.add_exception_handler(Exception, _internal)
    return app
