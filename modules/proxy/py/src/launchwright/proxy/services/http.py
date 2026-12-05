"""JSON calls to a provider API, with the fault scope of each failure (same rules as TS)."""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from typing import Any, Literal
from urllib.parse import urlsplit

import httpx
from launchwright.proxy.drivers.proxy.contract import FaultScope, ProxyFault
from launchwright.proxy.services.probe import observe_error
from launchwright.proxy.services.redact import scrub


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
    try:
        response = await client.request(
            method,
            url,
            headers={"accept": "application/json", **(headers or {})},
            params=params,
            json=body,
            timeout=timeout_ms / 1000,
        )
    except httpx.HTTPError as e:
        obs = observe_error(e)
        scope: FaultScope = refused if obs.kind == "refused" else "TRANSIENT"
        raise ProxyFault(
            f"proxy.{driver}.request",
            f"{driver} API {where} failed: {obs.kind}",
            scope,
            context=context,
        ) from e
    if not response.is_success:
        raise ProxyFault(
            f"proxy.{driver}.request",
            f"{driver} API {where} returned {response.status_code}",
            api_status_scope(response.status_code),
            context={
                **context,
                "status": response.status_code,
                "body": scrub(response.text[:200], secrets),
            },
        )
    if not response.content:
        return None
    try:
        return response.json()
    except ValueError as e:
        raise ProxyFault(
            f"proxy.{driver}.invalid",
            f"{driver} API {where} returned no JSON",
            "TRANSIENT",
            context=context,
        ) from e
