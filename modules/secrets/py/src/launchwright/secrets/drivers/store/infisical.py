"""The ``infisical`` store driver: the Infisical REST API with a Universal Auth identity."""

from __future__ import annotations

import asyncio
from typing import Any
from urllib.parse import quote

import httpx
from launchwright.kernel import (
    BaseDriver,
    Clock,
    LaunchwrightError,
    ProviderCall,
    ProviderOptions,
    SystemClock,
    client_send,
    provider_request_async,
)
from launchwright.secrets.drivers.store.contract import LIST, STORE_SPEC_VERSION
from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

#: Seconds before expiry at which the driver logs in again.
REFRESH_SECONDS = 60
_LOGIN = "universal-auth"
_ANY_STATUS = tuple(range(300, 600))
"""Every status outside 2xx. ``provider_request_async`` returns it, and ``_ensure_ok`` reads it."""


class InfisicalConfig(BaseModel):
    """The keys of the TS config. ``clientId`` and ``clientSecret`` are a machine identity."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")

    site_url: str = "https://app.infisical.com"
    client_id: str = Field(min_length=1)
    client_secret: str = Field(min_length=1)
    project_id: str = Field(min_length=1)
    environment: str = Field(min_length=1)
    secret_path: str = Field(default="/", pattern=r"^/")
    timeout_ms: int = Field(default=10_000, ge=1)
    refresh_ms: int = Field(default=REFRESH_SECONDS * 1000, ge=0)

class InfisicalSecretsDriver(BaseDriver):
    """Reads the shared secrets of one project, environment and path. It supports ``list``.

    No request follows a redirect, so a credential never leaves the site.
    """

    def __init__(
        self,
        cfg: dict[str, Any],
        *,
        client: httpx.AsyncClient | None = None,
        clock: Clock | None = None,
    ) -> None:
        super().__init__("infisical", STORE_SPEC_VERSION, [LIST])
        self._c = InfisicalConfig.model_validate(cfg)
        self._site = self._c.site_url.rstrip("/")
        self._client = client or httpx.AsyncClient(timeout=self._c.timeout_ms / 1000)
        self._clock = clock or SystemClock()
        self._token: tuple[str, float] | None = None
        self._lock = asyncio.Lock()

    async def get(self, key: str) -> str | None:
        path = f"/api/v3/secrets/raw/{quote(key, safe='')}"
        response = await self._request("get", key, path)
        if response.status_code == 404:
            return None
        secret = self._json("get", key, response).get("secret") or {}
        value = secret.get("secretValue")
        return value if isinstance(value, str) else None

    async def list(self, prefix: str) -> list[str]:
        response = await self._request("list", prefix, "/api/v3/secrets/raw")
        secrets = self._json("list", prefix, response).get("secrets") or []
        keys = (s.get("secretKey") for s in secrets)
        return sorted(k for k in keys if isinstance(k, str) and k.startswith(prefix))

    async def close(self) -> None:
        await self._client.aclose()

    def _fail(self, op: str, key: str, reason: str) -> LaunchwrightError:
        return LaunchwrightError(
            f"secrets.infisical.{op}",
            f'infisical: {op} of "{key}" failed ({reason})',
            context={"driver": "infisical", "op": op, "secret": key},
        )

    def _scope(self) -> dict[str, str]:
        c = self._c
        return {
            "workspaceId": c.project_id,
            "environment": c.environment,
            "secretPath": c.secret_path,
        }

    def _ensure_ok(self, op: str, key: str, response: httpx.Response) -> None:
        """Raises on a status other than 2xx, with the status only, never the body."""
        if response.is_success:
            return
        if response.status_code in (401, 403):
            self._token = None
        reason = f"HTTP {response.status_code}"
        if response.is_redirect:
            reason = f"redirect HTTP {response.status_code}, not followed"
        raise self._fail(op, key, reason)

    def _json(self, op: str, key: str, response: httpx.Response) -> dict[str, Any]:
        self._ensure_ok(op, key, response)
        try:
            body = response.json()
        except ValueError as error:
            raise self._fail(op, key, "the response is not JSON") from error
        if not isinstance(body, dict):
            raise self._fail(op, key, "the response is not a JSON object")
        return body

    async def _access_token(self) -> str:
        async with self._lock:
            now = self._clock.timestamp()
            if self._token is not None and self._token[1] - now > self._c.refresh_ms / 1000:
                return self._token[0]
            credentials = {"clientId": self._c.client_id, "clientSecret": self._c.client_secret}
            path = "/api/v1/auth/universal-auth/login"
            response = await self._send("login", _LOGIN, "POST", path, credentials)
            body = self._json("login", _LOGIN, response)
            token = body.get("accessToken")
            if not isinstance(token, str) or not token:
                raise self._fail("login", _LOGIN, "the response has no accessToken")
            self._token = (token, now + float(body.get("expiresIn") or 0))
            return token

    async def _request(self, op: str, key: str, path: str) -> httpx.Response:
        token = await self._access_token()
        headers = {"authorization": f"Bearer {token}"}
        return await self._send(op, key, "GET", path, None, params=self._scope(), headers=headers)

    async def _send(
        self,
        op: str,
        key: str,
        method: str,
        path: str,
        body: dict[str, Any] | None,
        *,
        params: dict[str, str] | None = None,
        headers: dict[str, str] | None = None,
    ) -> httpx.Response:
        url = str(httpx.URL(f"{self._site}{path}", params=params))
        call = ProviderCall(url=url, method=method, headers=headers or {}, json=body)
        options = ProviderOptions(
            area="secrets.infisical",
            supplier="infisical",
            allow=_ANY_STATUS,
            expect="raw",
            timeout_ms=self._c.timeout_ms,
        )
        try:
            answer = await provider_request_async(client_send(self._client), call, options)
        except LaunchwrightError as error:
            raise self._fail(op, key, "network error") from (error.__cause__ or error)
        response: httpx.Response = answer.body
        return response
