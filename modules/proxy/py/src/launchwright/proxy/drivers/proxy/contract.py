"""The ``proxy`` driver kind: where proxy addresses come from. Mirrors TS."""

from __future__ import annotations

import dataclasses
from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Literal, Protocol, runtime_checkable
from urllib.parse import quote

from launchwright.kernel import Driver, LaunchwrightError
from pydantic import SecretStr

PROXY_SPEC_VERSION = "1"

#: SESSION: this one proxy or session; the pool bans the exit for the task. PROVIDER: the whole
#: provider account; the circuit breaker skips the profile for ``cooldownMs``. TRANSIENT: nothing
#: is known; try again later.
type FaultScope = Literal["SESSION", "PROVIDER", "TRANSIENT"]
FAULT_SCOPES: tuple[FaultScope, ...] = ("SESSION", "PROVIDER", "TRANSIENT")

type ProxyScheme = Literal["http", "https", "socks5"]
PROXY_SCHEMES: tuple[ProxyScheme, ...] = ("http", "https", "socks5")

#: inventory: ``inventory()`` lists static proxies. country: ``lease()`` honors ``country``.
#: rotate: ``rotate()`` gives the same endpoint a new exit. replace: ``replace()`` swaps proxies.
CAPABILITIES = frozenset({"inventory", "country", "rotate", "replace"})

#: The text that replaces a password in a URL, a log line or an error.
MASK = "***"

# encodeURIComponent keeps these characters; quote() keeps letters, digits and "_.-~".
_URI_SAFE = "!*'()"


def _enc(value: str) -> str:
    return quote(value, safe=_URI_SAFE)


@dataclass(frozen=True)
class Proxy:
    """One proxy address. The password is a ``SecretStr``: ``repr``, ``str`` and logs never show it.

    ``url()`` gives it to a client; ``redacted_url()`` is for logs and errors.
    """

    #: Unique inside one profile.
    id: str
    #: The profile that gave the proxy.
    profile: str
    #: The driver kind of the profile, for example ``webshare``.
    driver: str
    scheme: ProxyScheme
    host: str
    port: int
    username: str | None = None
    password: SecretStr | None = field(default=None, repr=False)
    #: ISO 3166-1 alpha-2, upper case.
    country: str | None = None
    #: The public exit address, when the provider tells it. A probe compares it.
    exit_ip: str | None = None

    def __post_init__(self) -> None:
        if self.scheme not in PROXY_SCHEMES:
            raise LaunchwrightError(
                "proxy.endpoint.invalid",
                f"Unknown proxy scheme '{self.scheme}'",
                context={"profile": self.profile},
            )
        if not self.host or isinstance(self.port, bool) or not 1 <= self.port <= 65535:
            raise LaunchwrightError(
                "proxy.endpoint.invalid",
                f"Proxy {self.profile}/{self.id} needs a host and a port 1 to 65535",
                context={"profile": self.profile, "id": self.id},
            )
        if self.country is not None:
            object.__setattr__(self, "country", self.country.upper())

    def url(self) -> str:
        """The proxy URL with the credentials, for a client. Never log it."""
        secret = None if self.password is None else _enc(self.password.get_secret_value())
        return self._format(secret)

    def redacted_url(self) -> str:
        """The proxy URL with the password replaced by ``***``."""
        return self._format(None if self.password is None else MASK)

    def secret(self) -> str | None:
        """The password. Give it only to a client; never log it."""
        return None if self.password is None else self.password.get_secret_value()

    def with_(self, **changes: Any) -> Proxy:
        """A copy with some fields changed."""
        return dataclasses.replace(self, **changes)

    def __str__(self) -> str:
        return f"Proxy({self.profile}/{self.id} {self.redacted_url()})"

    def _format(self, password: str | None) -> str:
        user = _enc(self.username) if self.username is not None else ""
        auth = f"{user}:{password}@" if password is not None else (f"{user}@" if user else "")
        host = f"[{self.host}]" if ":" in self.host and not self.host.startswith("[") else self.host
        return f"{self.scheme}://{auth}{host}:{self.port}"


@dataclass(frozen=True)
class Lease:
    """A proxy given to one identity. A sticky lease keeps one exit for its life."""

    #: Unique inside one profile.
    id: str
    profile: str
    identity: str
    sticky: bool
    proxy: Proxy
    created_at: datetime
    expires_at: datetime | None = None


@dataclass(frozen=True)
class ProbeResult:
    ok: bool
    #: Set when ``ok`` is false.
    fault: FaultScope | None = None
    exit_ip: str | None = None
    #: A short reason without secrets.
    reason: str | None = None
    #: The country of the exit (ISO 3166-1 alpha-2, upper case), when the probe target tells it.
    country: str | None = None
    #: The fault token that the answer or the error held, when a token set the fault.
    token: str | None = None
    #: The HTTP status that set the fault, or the status of the answer that held ``token``.
    status: int | None = None


@dataclass(frozen=True)
class Replacement:
    """The answer of a ``replace()`` request."""

    id: str
    state: str
    removed: int | None
    added: int | None


@runtime_checkable
class ProxyProvider(Driver, Protocol):
    """Where proxy addresses come from. One driver object serves one profile: ``name`` is the
    driver kind and ``profile`` the profile name that every proxy and lease carries. A driver may
    also have ``plan`` (the listed plan), ``countries`` (the served countries of a gateway),
    ``invalidate()``, ``rotate()`` and ``replace()``. Every method is async."""

    profile: str

    async def inventory(self) -> list[Proxy]:
        """The static proxies. Without the capability ``inventory``, an empty list."""
        ...

    async def lease(
        self,
        identity: str,
        sticky: bool,
        *,
        country: str | None = None,
        exclude: Sequence[str] = (),
    ) -> Lease:
        """A proxy for ``identity``. A sticky lease gives the same proxy until ``release()``.
        ``exclude`` skips proxy ids. Raises ``ProxyFault``."""
        ...

    async def release(self, lease: Lease) -> None:
        """Ends a lease. A second release is not an error."""
        ...

    async def probe(self, proxy: Proxy) -> ProbeResult:
        """Checks one proxy. Never raises for a network failure."""
        ...


class ProxyFault(LaunchwrightError):
    """A provider error with the scope that it affects. Codes are ``proxy.<driver>.<what>``."""

    def __init__(
        self, code: str, message: str, scope: FaultScope, *, context: dict[str, Any] | None = None
    ) -> None:
        super().__init__(code, message, context={**(context or {}), "scope": scope})
        self.scope: FaultScope = scope


def fault_of(error: BaseException) -> FaultScope:
    """A ProxyFault keeps its scope; every other error is TRANSIENT."""
    return error.scope if isinstance(error, ProxyFault) else "TRANSIENT"


def missing_capability(driver: str, cap: str) -> LaunchwrightError:
    return LaunchwrightError(
        "proxy.capability.missing",
        f"Proxy driver '{driver}' lacks the capability '{cap}'",
        context={"driver": driver, "capability": cap},
    )
