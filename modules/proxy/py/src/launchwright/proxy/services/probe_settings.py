"""The probe config keys of a driver that probes through its proxy (webshare, dataimpulse,
iproyal). TS twin: ``probe-settings.mts``."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Annotated

from launchwright.proxy.services.probe import (
    DEFAULT_PROBE_TIMEOUT_MS,
    DEFAULT_PROBE_URL,
    FaultTokens,
    TokenScope,
)
from pydantic import BaseModel, ConfigDict, Field, ValidationInfo, field_validator

_Token = Annotated[str, Field(min_length=1)]


@dataclass(frozen=True)
class ProbeSettings:
    """What one probe of a profile does."""

    urls: tuple[str, ...]
    timeout_ms: int
    ipv4: bool
    tokens: FaultTokens


class ProbeConfig(BaseModel):
    """Config keys that every probing driver has. The keys are those of the TS config."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    #: One probe target. Default ``DEFAULT_PROBE_URL``. Not together with ``probeUrls``.
    probe_url: str | None = Field(default=None, alias="probeUrl")
    #: 1 to 3 probe targets, asked in order through the same proxy. Every answer must give
    #: one exit.
    probe_urls: list[str] | None = Field(
        default=None, min_length=1, max_length=3, alias="probeUrls"
    )
    probe_timeout_ms: int = Field(default=DEFAULT_PROBE_TIMEOUT_MS, ge=1, alias="probeTimeoutMs")
    #: True: an IPv6 exit is a SESSION fault.
    probe_ipv4: bool = Field(default=False, alias="probeIpv4")
    #: Provider error tokens by scope. None: the tokens of the driver.
    fault_tokens: dict[TokenScope, Annotated[list[_Token], Field(min_length=1)]] | None = Field(
        default=None, alias="faultTokens"
    )

    @field_validator("probe_urls")
    @classmethod
    def _one_form(cls, value: list[str] | None, info: ValidationInfo) -> list[str] | None:
        if value is not None and info.data.get("probe_url") is not None:
            raise ValueError("set probeUrl or probeUrls, not both")
        return value

    def probe_settings(self, default_tokens: FaultTokens | None = None) -> ProbeSettings:
        """The probe settings. ``faultTokens`` replaces ``default_tokens``, the tokens of the
        driver."""
        urls = self.probe_urls or [self.probe_url or DEFAULT_PROBE_URL]
        tokens: FaultTokens = (
            self.fault_tokens if self.fault_tokens is not None else (default_tokens or {})
        )
        return ProbeSettings(tuple(urls), self.probe_timeout_ms, self.probe_ipv4, tokens)
