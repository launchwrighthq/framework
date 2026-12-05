"""The base of providers that sell sessions on one gateway host (dataimpulse, iproyal)."""

from __future__ import annotations

import re
from abc import abstractmethod
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import timedelta
from typing import Literal

from launchwright.kernel import BaseDriver
from launchwright.proxy.drivers.proxy.contract import (
    PROXY_SPEC_VERSION,
    Lease,
    ProbeResult,
    Proxy,
)
from launchwright.proxy.services.dial import DialResolve, dial_address, system_resolve
from launchwright.proxy.services.leases import Clock, LeaseBook, check_lease_options
from launchwright.proxy.services.probe import (
    FaultTokens,
    ProbeFetch,
    default_probe_fetch,
    probe_through,
)
from launchwright.proxy.services.probe_settings import ProbeConfig
from pydantic import Field, SecretStr, field_validator

#: A DNS host name or an IPv4 address. Fields that use it also set ``max_length=253``.
_COUNTRY = re.compile(r"[A-Za-z]{2}")

HOST_PATTERN = (
    r"^([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)*[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?$"
)


class GatewayConfig(ProbeConfig):
    """Config keys that every gateway driver has. The keys are those of the TS config."""

    scheme: Literal["http", "socks5"] = "http"
    session_ttl_minutes: int = Field(default=120, ge=1, le=1440, alias="sessionTtlMinutes")
    #: The countries that the profile serves. Without it, every country.
    countries: list[str] | None = Field(default=None, min_length=1)
    #: True: each new lease dials the first global IPv4 address of the gateway host.
    dial_ipv4: bool = Field(default=False, alias="dialIpv4")

    @field_validator("countries")
    @classmethod
    def _countries(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            return None
        for c in value:
            if not _COUNTRY.fullmatch(c):
                raise ValueError(f"'{c}' is not an ISO 3166-1 alpha-2 code")
        return [c.upper() for c in value]


@dataclass(frozen=True)
class GatewaySession:
    id: str
    port: int
    username: str
    password: str


class GatewayProxyProvider(BaseDriver):
    """No inventory. A sticky lease is one session for ``sessionTtlMinutes``; a rotating lease
    leaves from a new address per connection. A refused gateway is a PROVIDER fault. With
    ``dialIpv4``, a new lease holds the first global IPv4 address of the gateway in ``host``,
    and a held lease keeps its address until it ends. ``fault_tokens`` is the default of the
    driver, which the ``faultTokens`` key replaces."""

    def __init__(
        self,
        name: str,
        host: str,
        config: GatewayConfig,
        *,
        profile: str | None = None,
        probe_fetch: ProbeFetch | None = None,
        now: Clock | None = None,
        resolve: DialResolve | None = None,
        fault_tokens: FaultTokens | None = None,
    ) -> None:
        super().__init__(name, PROXY_SPEC_VERSION, ["country"])
        self.profile = profile or name
        #: The served countries; None serves every country.
        self.countries: tuple[str, ...] | None = (
            tuple(config.countries) if config.countries is not None else None
        )
        self._host = host
        self._gateway = config
        self._book = LeaseBook(now)
        self._probe_fetch = probe_fetch or default_probe_fetch
        self._resolve = resolve or system_resolve
        self._probing = config.probe_settings(fault_tokens)

    @abstractmethod
    def session(self, sticky: bool, country: str | None, taken: set[str]) -> GatewaySession:
        """The session of a new lease. ``taken`` holds the proxy ids of the other leases."""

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
        """A session lease. ``exclude`` skips session ids, such as the sticky port of a held
        session."""
        wanted = check_lease_options(identity, country)
        held = self._book.held(identity, country=wanted, exclude=exclude) if sticky else None
        if held is not None:
            return held
        s = self.session(sticky, wanted, self._book.taken_by(identity) | set(exclude))
        dial = self._gateway.dial_ipv4
        host = await dial_address(self._host, self._resolve) if dial else self._host
        proxy = Proxy(
            id=s.id,
            profile=self.profile,
            driver=self.name,
            scheme=self._gateway.scheme,
            host=host,
            port=s.port,
            username=s.username,
            password=SecretStr(s.password),
            country=wanted,
        )
        ttl = timedelta(minutes=self._gateway.session_ttl_minutes, seconds=-10) if sticky else None
        return self._book.hold(self._book.make(identity, sticky, proxy, ttl=ttl))

    async def release(self, lease: Lease) -> None:
        self._book.drop(lease)

    async def probe(self, proxy: Proxy) -> ProbeResult:
        return await probe_through(
            proxy,
            fetch=self._probe_fetch,
            url=self._probing.urls,
            timeout_ms=self._probing.timeout_ms,
            refused="PROVIDER",
            expected_exit=proxy.exit_ip,
            ipv4=self._probing.ipv4,
            tokens=self._probing.tokens,
        )
