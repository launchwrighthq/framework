"""JSON calls to a provider API, with the fault scope of each failure (same rules as TS)."""

from __future__ import annotations

import json
from collections.abc import Iterable, Mapping
from typing import Any, Literal
from urllib.parse import urlencode, urlsplit

import httpx
from launchwright.kernel import (
    LaunchwrightError,
    ProviderCall,
    ProviderOptions,
    ProviderResponse,
    client_send,
    provider_request_async,
)
from launchwright.proxy.drivers.proxy.contract import FaultScope, ProxyFault
from launchwright.proxy.services.probe import observe_error
from launchwright.proxy.services.redact import scrub

_REFUSALS = tuple(range(400, 600))
"""The 4xx and 5xx statuses. ``provider_request_async`` returns them, and ``api_status_scope``
reads each one."""


def api_status_scope(status: int) -> FaultScope:
    """401, 402, 403 are PROVIDER; 404 and 409 are SESSION; every other status is TRANSIENT."""
    if status in (401, 402, 403):
        return "PROVIDER"
    if status in (404, 409):
        return "SESSION"
    return "TRANSIENT"


async def api_json(
    client: httpx.AsyncClient,
    *,
    driver: str,
    method: Literal["GET", "POST"],
    url: str,
    headers: Mapping[str, str] | None = None,
    params: Mapping[str, str] | None = None,
    body: Any = None,
    timeout_ms: int,
    refused: FaultScope = "TRANSIENT",
    secrets: Iterable[str | None] = (),
) -> Any:
    """One JSON API call. Raise ``ProxyFault`` ``proxy.<driver>.request`` on a failure."""
    path = urlsplit(url).path
    where = f"{method} {path}"
    context: dict[str, Any] = {"driver": driver, "method": method, "path": path}
    query = f"{'&' if '?' in url else '?'}{urlencode(params)}" if params else ""
    call = ProviderCall(url=f"{url}{query}", method=method, headers=headers or {}, json=body)
    options = ProviderOptions(
        area=f"proxy.{driver}",
        supplier=driver,
        allow=_REFUSALS,
        expect="text",
        timeout_ms=timeout_ms,
    )
    try:
        response = await provider_request_async(client_send(client), call, options)
    except LaunchwrightError as e:
        raise _failure(e, driver, where, context, refused) from e
    if response.status >= 300:
        raise ProxyFault(
            f"proxy.{driver}.request",
            f"{driver} API {where} returned {response.status}",
            api_status_scope(response.status),
            context={
                **context,
                "status": response.status,
                "body": scrub(response.body[:200], secrets),
            },
        )
    return _json_of(response, driver, where, context)


def _failure(
    error: LaunchwrightError,
    driver: str,
    where: str,
    context: dict[str, Any],
    refused: FaultScope,
) -> ProxyFault:
    """The fault of a call that got no answer, or a redirect that was not followed."""
    if error.code == f"proxy.{driver}.redirect":
        status = error.context.get("status")
        return ProxyFault(
            f"proxy.{driver}.request",
            f"{driver} API {where} returned {status}",
            "TRANSIENT",
            context={**context, "status": status},
        )
    obs = observe_error(error.__cause__ or error)
    scope: FaultScope = refused if obs.kind == "refused" else "TRANSIENT"
    return ProxyFault(
        f"proxy.{driver}.request",
        f"{driver} API {where} failed: {obs.kind}",
        scope,
        context=context,
    )


def _json_of(response: ProviderResponse, driver: str, where: str, context: dict[str, Any]) -> Any:
    text: str = response.body
    if not text:
        return None
    try:
        return json.loads(text)
    except ValueError as e:
        raise ProxyFault(
            f"proxy.{driver}.invalid",
            f"{driver} API {where} returned no JSON",
            "TRANSIENT",
            context=context,
        ) from e
