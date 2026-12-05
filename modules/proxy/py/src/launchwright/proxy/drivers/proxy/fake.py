"""The ``fake`` driver: an in-memory provider for tests, with every capability."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import replace
from typing import Any

from launchwright.kernel import BaseDriver
from launchwright.proxy.drivers.proxy.contract import (
    PROXY_SPEC_VERSION,
    Lease,
    ProbeResult,
    Proxy,
    ProxyFault,
    Replacement,
)
from launchwright.proxy.services.leases import Clock, LeaseBook, check_lease_options, pick_proxy
from pydantic import BaseModel, ConfigDict, Field, SecretStr


class FakeConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    count: int = Field(default=3, ge=1, le=250)
    countries: list[str] = Field(default_factory=lambda: ["US", "DE"], min_length=1)


class FakeProxyProvider(BaseDriver):
    """Proxy ``fake-<n>`` is ``http://user-<n>:pass-<n>@203.0.113.<n>:8000``; its probe shows
    the exit ``203.0.113.<n>``. ``set_probe()`` and ``fail_leases()`` script failures."""

    def __init__(
        self,
        config: dict[str, Any] | None = None,
        *,
        profile: str | None = None,
        now: Clock | None = None,
    ) -> None:
        self.config = FakeConfig.model_validate(config or {})
        super().__init__("fake", PROXY_SPEC_VERSION, ["inventory", "country", "rotate", "replace"])
        self.profile = profile or self.name
        self.calls: list[str] = []
        self._book = LeaseBook(now)
        self._probes: dict[str, ProbeResult] = {}
        self._all_probes: ProbeResult | None = None
        self._lease_fault: ProxyFault | None = None
        self.proxies = [self._make(n) for n in range(1, self.config.count + 1)]
        self._next = self.config.count + 1

    def set_probe(self, proxy_id: str | None, result: ProbeResult | None) -> None:
        """The probe result of one proxy id, or of every proxy when ``proxy_id`` is None."""
        if proxy_id is None:
            self._all_probes = result
        elif result is None:
            self._probes.pop(proxy_id, None)
        else:
            self._probes[proxy_id] = result

    def fail_leases(self, fault: ProxyFault | None) -> None:
        self._lease_fault = fault

    async def inventory(self) -> list[Proxy]:
        self.calls.append("inventory")
        return list(self.proxies)

    async def lease(
        self,
        identity: str,
        sticky: bool,
        *,
        country: str | None = None,
        exclude: Sequence[str] = (),
    ) -> Lease:
        self.calls.append(f"lease {identity}")
        wanted = check_lease_options(identity, country)
        if self._lease_fault is not None:
            raise self._lease_fault
        held = self._book.held(identity, country=wanted, exclude=exclude) if sticky else None
        if held is not None:
            return held
        proxy = pick_proxy(
            self.name,
            self.proxies,
            identity,
            sticky,
            country=wanted,
            exclude=exclude,
            taken=self._book.taken_by(identity),
        )
        return self._book.hold(self._book.make(identity, sticky, proxy))

    async def release(self, lease: Lease) -> None:
        self.calls.append(f"release {lease.identity}")
        self._book.drop(lease)

    async def probe(self, proxy: Proxy) -> ProbeResult:
        self.calls.append(f"probe {proxy.id}")
        scripted = self._probes.get(proxy.id) or self._all_probes
        if scripted is not None:
            return scripted
        return ProbeResult(True, exit_ip=proxy.exit_ip or proxy.host)

    async def rotate(self, lease: Lease) -> Lease:
        self.calls.append(f"rotate {lease.identity}")
        n = self._next
        self._next += 1
        rotated = replace(lease, proxy=lease.proxy.with_(exit_ip=f"198.51.100.{n % 250}"))
        self._book.drop(lease)
        return self._book.hold(rotated)

    async def replace(self, proxies: Sequence[Proxy], *, country: str | None = None) -> Replacement:
        self.calls.append("replace " + ",".join(p.id for p in proxies))
        ids = {p.id for p in proxies}
        before = len(self.proxies)
        self.proxies = [p for p in self.proxies if p.id not in ids]
        removed = before - len(self.proxies)
        for _ in range(removed):
            self.proxies.append(self._make(self._next))
            self._next += 1
        return Replacement(f"fake-replace-{self._next}", "completed", removed, removed)

    def _make(self, n: int) -> Proxy:
        countries = self.config.countries
        return Proxy(
            id=f"fake-{n}",
            profile=self.profile,
            driver=self.name,
            scheme="http",
            host=f"203.0.113.{n % 250}",
            port=8000,
            username=f"user-{n}",
            password=SecretStr(f"pass-{n}"),
            country=countries[(n - 1) % len(countries)],
            exit_ip=f"203.0.113.{n % 250}",
        )
