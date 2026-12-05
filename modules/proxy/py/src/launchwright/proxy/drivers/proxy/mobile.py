"""The ``mobile`` driver: the HTTP control API of a mobile proxy daemon.

``GET /pick``, ``POST /rotate``, ``GET /status`` (README, "Mobile control API"). A refused
connection to the daemon is a PROVIDER fault: the daemon is the whole provider.
"""

from __future__ import annotations

import dataclasses
from collections.abc import Sequence
from typing import Any, Literal

import httpx
from launchwright.kernel import BaseDriver
from launchwright.proxy.drivers.proxy.contract import (
    PROXY_SPEC_VERSION,
    Lease,
    ProbeResult,
    Proxy,
    ProxyFault,
    fault_of,
)
from launchwright.proxy.services.http import api_json
from launchwright.proxy.services.leases import Clock, LeaseBook, check_lease_options
from launchwright.proxy.services.probe import Observation, classify_probe
from pydantic import BaseModel, ConfigDict, Field, SecretStr, ValidationError


class MobileConfig(BaseModel):
    """Config of the ``mobile`` driver. The keys are those of the TS config."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    #: The base URL of the control API, for example ``http://192.0.2.2:8080``.
    url: str = Field(pattern=r"^https?://")
    #: Sent as ``Authorization: Bearer <token>`` when set.
    token: SecretStr | None = None
    timeout_ms: int = Field(default=10_000, ge=1, alias="timeoutMs")


class MobileEndpoint(BaseModel):
    """The endpoint that ``GET /pick`` and ``POST /rotate`` answer."""

    id: str = Field(min_length=1)
    scheme: Literal["http", "https", "socks5"]
    host: str = Field(min_length=1)
    port: int = Field(ge=1, le=65535)
    username: str | None = None
    password: str | None = None
    country: str | None = Field(default=None, pattern=r"^[A-Za-z]{2}$")
    exit_ip: str | None = Field(default=None, alias="exitIp")


class MobileStatus(BaseModel):
    """The answer of ``GET /status``."""

    id: str | None = None
    state: Literal["up", "rotating", "down"]
    exit_ip: str | None = Field(default=None, alias="exitIp")


class MobileProxyProvider(BaseDriver):
    def __init__(
        self,
        config: dict[str, Any],
        *,
        profile: str | None = None,
        client: httpx.AsyncClient | None = None,
        now: Clock | None = None,
    ) -> None:
        super().__init__("mobile", PROXY_SPEC_VERSION, ["country", "rotate"])
        self.config = MobileConfig.model_validate(config)
        self.profile = profile or self.name
        self._client_given = client
        self._client_owned: httpx.AsyncClient | None = None
        self._book = LeaseBook(now)

    @property
    def _client(self) -> httpx.AsyncClient:
        """The given client, or one this driver makes on first use and closes in ``aclose``."""
        if self._client_given is not None:
            return self._client_given
        if self._client_owned is None:
            self._client_owned = httpx.AsyncClient()
        return self._client_owned

    async def aclose(self) -> None:
        if self._client_owned is not None:
            await self._client_owned.aclose()
            self._client_owned = None

    async def _call(
        self,
        method: Literal["GET", "POST"],
        path: str,
        params: dict[str, str] | None = None,
        body: Any = None,
    ) -> Any:
        token = self.config.token.get_secret_value() if self.config.token else None
        return await api_json(
            self._client,
            driver=self.name,
            method=method,
            url=f"{self.config.url.rstrip('/')}{path}",
            params=params,
            headers={"authorization": f"Bearer {token}"} if token else {},
            body=body,
            timeout_ms=self.config.timeout_ms,
            refused="PROVIDER",
            secrets=[token],
        )

    def _endpoint(self, body: Any, path: str) -> Proxy:
        try:
            e = MobileEndpoint.model_validate(body)
        except ValidationError as err:
            raise ProxyFault(
                "proxy.mobile.invalid",
                f"The mobile daemon answered {path} with an endpoint of an unknown shape",
                "TRANSIENT",
            ) from err
        return Proxy(
            id=e.id,
            profile=self.profile,
            driver=self.name,
            scheme=e.scheme,
            host=e.host,
            port=e.port,
            username=e.username,
            password=SecretStr(e.password) if e.password is not None else None,
            country=e.country,
            exit_ip=e.exit_ip,
        )

    async def inventory(self) -> list[Proxy]:
        return []

    async def lease(
        self,
        identity: str,
        sticky: bool,
        *,
        country: str | None = None,
        exclude: Sequence[str] = (),
    ) -> Lease:
        """The daemon picks the proxy with ``GET /pick``."""
        wanted = check_lease_options(identity, country)
        held = self._book.held(identity, country=wanted, exclude=exclude) if sticky else None
        if held is not None:
            return held
        params = {"identity": identity, "sticky": "1" if sticky else "0"}
        if wanted is not None:
            params["country"] = wanted
        if exclude:
            params["exclude"] = ",".join(exclude)
        proxy = self._endpoint(await self._call("GET", "/pick", params), "/pick")
        return self._book.hold(self._book.make(identity, sticky, proxy))

    async def release(self, lease: Lease) -> None:
        self._book.drop(lease)

    async def probe(self, proxy: Proxy) -> ProbeResult:
        try:
            body = await self._call("GET", "/status", {"id": proxy.id})
        except ProxyFault as e:
            return ProbeResult(False, fault_of(e), reason=e.message)
        try:
            s = MobileStatus.model_validate(body)
        except ValidationError:
            return ProbeResult(False, "TRANSIENT", reason="status of an unknown shape")
        if s.state == "down":
            return ProbeResult(False, "PROVIDER", reason="daemon reports down")
        if s.state == "rotating":
            return ProbeResult(False, "TRANSIENT", reason="daemon is rotating")
        if s.exit_ip is None:
            return ProbeResult(True)
        return classify_probe(Observation("exit", ip=s.exit_ip), "PROVIDER", proxy.exit_ip)

    async def rotate(self, lease: Lease) -> Lease:
        """``POST /rotate``: the same endpoint with a new carrier address."""
        proxy = self._endpoint(
            await self._call("POST", "/rotate", body={"id": lease.proxy.id}), "/rotate"
        )
        self._book.drop(lease)
        return self._book.hold(dataclasses.replace(lease, proxy=proxy))
