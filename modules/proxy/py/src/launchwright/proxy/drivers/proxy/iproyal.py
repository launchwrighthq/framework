"""The ``iproyal`` driver: IPRoyal gateway sessions, the session in the password."""

from __future__ import annotations

from typing import Any

from launchwright.proxy.services.dial import DialResolve
from launchwright.proxy.services.gateway import (
    HOST_PATTERN,
    GatewayConfig,
    GatewayProxyProvider,
    GatewaySession,
)
from launchwright.proxy.services.leases import Clock, lease_id, session_key
from launchwright.proxy.services.probe import ProbeFetch
from pydantic import Field, SecretStr, field_validator

#: Password parts that a lease adds. The configured password holds none of them.
IPROYAL_PARAMETERS = ("_country-", "_session-", "_lifetime-")


class IpRoyalConfig(GatewayConfig):
    """Config of the ``iproyal`` driver. The keys are those of the TS config."""

    username: str = Field(min_length=1)
    #: The base password, without session parameters.
    password: SecretStr = Field(min_length=1)
    host: str = Field(default="geo.iproyal.com", pattern=HOST_PATTERN, max_length=253)
    #: Every session dials this one port.
    port: int = Field(default=12321, ge=1, le=65535)

    @field_validator("password")
    @classmethod
    def _base(cls, value: SecretStr) -> SecretStr:
        if any(p in value.get_secret_value() for p in IPROYAL_PARAMETERS):
            raise ValueError("password must not hold session parameters")
        return value


class IpRoyalProxyProvider(GatewayProxyProvider):
    """``<password>_country-<cc>_session-<key>_lifetime-<minutes>m`` for a sticky lease,
    ``<password>_country-<cc>`` for a rotating lease."""

    def __init__(
        self,
        config: dict[str, Any],
        *,
        profile: str | None = None,
        probe_fetch: ProbeFetch | None = None,
        now: Clock | None = None,
        resolve: DialResolve | None = None,
    ) -> None:
        self.config = IpRoyalConfig.model_validate(config)
        super().__init__(
            "iproyal",
            self.config.host,
            self.config,
            profile=profile,
            probe_fetch=probe_fetch,
            now=now,
            resolve=resolve,
        )

    def session(self, sticky: bool, country: str | None, taken: set[str]) -> GatewaySession:
        c = self.config
        base = c.password.get_secret_value() + (
            f"_country-{country.lower()}" if country is not None else ""
        )
        if not sticky:
            return GatewaySession(lease_id(self.name), c.port, c.username, base)
        key = session_key(8)
        password = f"{base}_session-{key}_lifetime-{c.session_ttl_minutes}m"
        return GatewaySession(f"{self.name}:{key}", c.port, c.username, password)
