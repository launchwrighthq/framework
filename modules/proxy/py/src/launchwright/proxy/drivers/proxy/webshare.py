"""The ``webshare`` driver: Webshare static proxies over the REST API.

``inventory()`` reads every page of ``GET /v2/proxy/list/``; ``replace()`` sends
``POST /v3/proxy/replace/``. A probe expects the exit to be the listed proxy address.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any, Literal
from urllib.parse import urlencode, urlsplit

import httpx
from launchwright.kernel import BaseDriver, LaunchwrightError
from launchwright.proxy.drivers.proxy.contract import (
    PROXY_SPEC_VERSION,
    Lease,
    ProbeResult,
    Proxy,
    ProxyFault,
    Replacement,
)
from launchwright.proxy.services.http import api_json
from launchwright.proxy.services.leases import (
    Clock,
    LeaseBook,
    check_lease_options,
    pick_proxy,
    utc_now,
)
from launchwright.proxy.services.probe import (
    ProbeFetch,
    default_probe_fetch,
    probe_through,
)
from launchwright.proxy.services.probe_settings import ProbeConfig
from pydantic import BaseModel, Field, SecretStr, ValidationError, field_validator

_COUNTRY = r"^[A-Za-z]{2}$"
_MAX_PAGES = 100


class WebshareConfig(ProbeConfig):
    """Config of the ``webshare`` driver. The keys are those of the TS config."""

    #: The API key. It goes only into the ``Authorization: Token <key>`` header.
    api_key: SecretStr = Field(alias="apiKey", min_length=1)
    api_url: str = Field(default="https://proxy.webshare.io/api", alias="apiUrl")
    plan_id: str | None = Field(default=None, alias="planId")
    countries: list[str] | None = None
    scheme: Literal["http", "socks5"] = "http"
    page_size: int = Field(default=100, ge=1, le=100, alias="pageSize")
    inventory_ttl_ms: int = Field(default=300_000, ge=0, alias="inventoryTtlMs")
    timeout_ms: int = Field(default=30_000, ge=1, alias="timeoutMs")

    @field_validator("plan_id", mode="before")
    @classmethod
    def _plan(cls, value: object) -> object:
        return str(value) if isinstance(value, int) else value

    @field_validator("countries")
    @classmethod
    def _countries(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            return None
        for c in value:
            if len(c) != 2 or not c.isalpha():
                raise ValueError(f"'{c}' is not an ISO 3166-1 alpha-2 code")
        return [c.upper() for c in value]


class _Item(BaseModel):
    id: str | int
    username: str = Field(min_length=1)
    password: str = Field(min_length=1)
    proxy_address: str = Field(min_length=1)
    port: int = Field(ge=1, le=65535)
    valid: bool
    country_code: str | None = None


class _Page(BaseModel):
    count: int = Field(ge=0)
    next: str | None
    results: list[_Item]


class _Replacement(BaseModel):
    id: str | int
    state: str
    proxies_removed: int | None
    proxies_added: int | None


class WebshareProxyProvider(BaseDriver):
    def __init__(
        self,
        config: dict[str, Any],
        *,
        profile: str | None = None,
        client: httpx.AsyncClient | None = None,
        probe_fetch: ProbeFetch | None = None,
        now: Clock | None = None,
    ) -> None:
        super().__init__("webshare", PROXY_SPEC_VERSION, ["inventory", "country", "replace"])
        self.config = WebshareConfig.model_validate(config)
        self.profile = profile or self.name
        self._client_given = client
        self._client_owned: httpx.AsyncClient | None = None
        self._probe_fetch = probe_fetch or default_probe_fetch
        self._probing = self.config.probe_settings()
        self._book = LeaseBook(now)
        self._clock = now or utc_now
        self._cache: tuple[float, list[Proxy]] | None = None

    @property
    def plan(self) -> str | None:
        """The plan that ``inventory()`` lists."""
        return self.config.plan_id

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

    def _now_ms(self) -> float:
        return self._clock().timestamp() * 1000

    @property
    def _root(self) -> str:
        return self.config.api_url.rstrip("/")

    @property
    def _headers(self) -> dict[str, str]:
        return {"authorization": f"Token {self.config.api_key.get_secret_value()}"}

    async def inventory(self) -> list[Proxy]:
        """The valid proxies of the plan. A read list is kept for ``inventoryTtlMs``."""
        at = self._now_ms()
        if self._cache is not None and at - self._cache[0] < self.config.inventory_ttl_ms:
            return list(self._cache[1])
        proxies = await self._read_list()
        self._cache = (at, proxies)
        return list(proxies)

    def invalidate(self) -> None:
        self._cache = None

    async def _read_list(self) -> list[Proxy]:
        query = {"mode": "direct", "page": "1", "page_size": str(self.config.page_size)}
        if self.config.plan_id is not None:
            query["plan_id"] = self.config.plan_id
        if self.config.countries:
            query["country_code__in"] = ",".join(self.config.countries)
        first = f"{self._root}/v2/proxy/list/?{urlencode(query)}"
        start = urlsplit(first)
        out: dict[str, Proxy] = {}
        url: str | None = first
        count: int | None = None
        seen = 0
        page = 0
        while url is not None:
            nxt = urlsplit(url)
            if page >= _MAX_PAGES or (nxt.scheme, nxt.netloc, nxt.path) != (
                start.scheme,
                start.netloc,
                start.path,
            ):
                raise ProxyFault(
                    "proxy.webshare.invalid",
                    "Webshare list paging left the list endpoint or passed 100 pages",
                    "TRANSIENT",
                    context={"page": page},
                )
            body = await api_json(
                self._client,
                driver=self.name,
                method="GET",
                url=url,
                headers=self._headers,
                timeout_ms=self.config.timeout_ms,
                secrets=[self.config.api_key.get_secret_value()],
            )
            try:
                parsed = _Page.model_validate(body)
            except ValidationError as e:
                raise ProxyFault(
                    "proxy.webshare.invalid",
                    "Webshare returned a proxy list of an unknown shape",
                    "TRANSIENT",
                    context={"page": page + 1},
                ) from e
            if count is None:
                count = parsed.count
            seen += len(parsed.results)
            for item in parsed.results:
                if not item.valid:
                    continue
                out[str(item.id)] = Proxy(
                    id=str(item.id),
                    profile=self.profile,
                    driver=self.name,
                    scheme=self.config.scheme,
                    host=item.proxy_address,
                    port=item.port,
                    username=item.username,
                    password=SecretStr(item.password),
                    country=item.country_code or None,
                    exit_ip=item.proxy_address,
                )
            url = parsed.next
            page += 1
        if seen != count:
            raise ProxyFault(
                "proxy.webshare.invalid",
                f"Webshare listed {seen} proxies but counted {count}",
                "TRANSIENT",
            )
        return list(out.values())

    async def lease(
        self,
        identity: str,
        sticky: bool,
        *,
        country: str | None = None,
        exclude: Sequence[str] = (),
    ) -> Lease:
        wanted = check_lease_options(identity, country)
        held = self._book.held(identity, country=wanted, exclude=exclude) if sticky else None
        if held is not None:
            return held
        proxy = pick_proxy(
            self.name,
            await self.inventory(),
            identity,
            sticky,
            country=wanted,
            exclude=exclude,
            taken=self._book.taken_by(identity),
        )
        return self._book.hold(self._book.make(identity, sticky, proxy))

    async def release(self, lease: Lease) -> None:
        self._book.drop(lease)

    async def probe(self, proxy: Proxy) -> ProbeResult:
        return await probe_through(
            proxy,
            fetch=self._probe_fetch,
            url=self._probing.urls,
            timeout_ms=self._probing.timeout_ms,
            refused="SESSION",
            expected_exit=proxy.exit_ip,
            ipv4=self._probing.ipv4,
            tokens=self._probing.tokens,
        )

    async def replace(self, proxies: Sequence[Proxy], *, country: str | None = None) -> Replacement:
        """Ask Webshare to replace these proxies by address, with proxies of ``country`` or any.

        Webshare works on it in the background; ``state`` starts as ``validating``.
        """
        if not proxies:
            raise LaunchwrightError(
                "proxy.webshare.replace.empty", "replace() needs at least one proxy"
            )
        wanted = check_lease_options("replace", country)
        count = len(proxies)
        target: dict[str, Any] = (
            {"type": "country", "country_code": wanted, "count": count}
            if wanted is not None
            else {"type": "any", "count": count}
        )
        query = f"?{urlencode({'plan_id': self.config.plan_id})}" if self.config.plan_id else ""
        body = await api_json(
            self._client,
            driver=self.name,
            method="POST",
            url=f"{self._root}/v3/proxy/replace/{query}",
            headers=self._headers,
            timeout_ms=self.config.timeout_ms,
            secrets=[self.config.api_key.get_secret_value()],
            body={
                "to_replace": {
                    "type": "ip_address",
                    "ip_addresses": [p.host for p in proxies],
                    "count": count,
                },
                "replace_with": [target],
                "dry_run": False,
            },
        )
        self.invalidate()
        try:
            parsed = _Replacement.model_validate(body)
        except ValidationError as e:
            raise ProxyFault(
                "proxy.webshare.invalid",
                "Webshare returned a replacement of an unknown shape",
                "TRANSIENT",
            ) from e
        return Replacement(
            str(parsed.id), parsed.state, parsed.proxies_removed, parsed.proxies_added
        )
