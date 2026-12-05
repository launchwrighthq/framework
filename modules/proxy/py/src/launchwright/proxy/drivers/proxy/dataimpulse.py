"""The ``dataimpulse`` driver: DataImpulse gateway sessions, the session in the user name."""

from __future__ import annotations

import secrets
from typing import Any, Self

from launchwright.proxy.drivers.proxy.contract import ProxyFault
from launchwright.proxy.services.dial import DialResolve
from launchwright.proxy.services.gateway import (
    HOST_PATTERN,
    GatewayConfig,
    GatewayProxyProvider,
    GatewaySession,
)
from launchwright.proxy.services.leases import Clock, lease_id
from launchwright.proxy.services.probe import FaultTokens, ProbeFetch
from pydantic import BaseModel, ConfigDict, Field, SecretStr, model_validator


class PortRange(BaseModel):
    model_config = ConfigDict(extra="forbid")

    from_: int = Field(alias="from", ge=1, le=65535)
    to: int = Field(ge=1, le=65535)

    @model_validator(mode="after")
    def _order(self) -> Self:
        if self.from_ > self.to:
            raise ValueError("stickyPorts.from must not be above stickyPorts.to")
        return self


class DataImpulseConfig(GatewayConfig):
    """Config of the ``dataimpulse`` driver. The keys are those of the TS config."""

    login: str = Field(pattern=r"^[A-Za-z0-9_-]+$")
    password: SecretStr = Field(min_length=1)
    host: str = Field(default="gw.dataimpulse.com", pattern=HOST_PATTERN, max_length=253)
    #: The rotating port: a new exit per connection.
    port: int = Field(default=823, ge=1, le=65535)
    #: The sticky ports: one port is one sticky session.
    sticky_ports: PortRange = Field(
        default_factory=lambda: PortRange.model_validate({"from": 10000, "to": 20000}),
        alias="stickyPorts",
    )

    @model_validator(mode="after")
    def _login(self) -> Self:
        if "__" in self.login:
            raise ValueError('login must not hold "__"')
        return self


#: The gateway tokens that mean the account is refused for every lease. ``faultTokens`` replaces
#: them.
DATAIMPULSE_FAULT_TOKENS: FaultTokens = {"PROVIDER": ("TRAFFIC_EXHAUSTED",)}


def _user(login: str, params: list[str]) -> str:
    return f"{login}__{';'.join(params)}" if params else login


class DataImpulseProxyProvider(GatewayProxyProvider):
    """DataImpulse gateway sessions, the session in the user name.

    A sticky lease takes a free port of ``stickyPorts`` and the user name
    ``<login>__cr.<cc>;sessttl.<minutes>``. A rotating lease uses ``port`` and
    ``<login>__cr.<cc>``.
    """

    def __init__(
        self,
        config: dict[str, Any],
        *,
        profile: str | None = None,
        probe_fetch: ProbeFetch | None = None,
        now: Clock | None = None,
        resolve: DialResolve | None = None,
    ) -> None:
        self.config = DataImpulseConfig.model_validate(config)
        super().__init__(
            "dataimpulse",
            self.config.host,
            self.config,
            profile=profile,
            probe_fetch=probe_fetch,
            now=now,
            resolve=resolve,
            fault_tokens=DATAIMPULSE_FAULT_TOKENS,
        )

    def session(self, sticky: bool, country: str | None, taken: set[str]) -> GatewaySession:
        c = self.config
        password = c.password.get_secret_value()
        params = [f"cr.{country.lower()}"] if country is not None else []
        if not sticky:
            return GatewaySession(lease_id(self.name), c.port, _user(c.login, params), password)
        low, high = c.sticky_ports.from_, c.sticky_ports.to
        size = high - low + 1
        start = secrets.randbelow(size)
        for i in range(size):
            port = low + (start + i) % size
            if f"{self.name}:{port}" not in taken:
                username = _user(c.login, [*params, f"sessttl.{c.session_ttl_minutes}"])
                return GatewaySession(f"{self.name}:{port}", port, username, password)
        raise ProxyFault(
            "proxy.dataimpulse.exhausted",
            "Every DataImpulse sticky port is held",
            "TRANSIENT",
            context={"from": low, "to": high},
        )
