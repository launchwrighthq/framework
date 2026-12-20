"""Settings section ``http`` of launchwright-http. Keys take snake or camel case."""

import ipaddress
from typing import Annotated, Literal

from launchwright.kernel import SectionModel
from pydantic import ConfigDict, Field, SecretStr, field_validator
from pydantic.alias_generators import to_camel

TRUSTED_PROXY_PRESETS: dict[str, tuple[str, ...]] = {
    "cloudflare": (
        "173.245.48.0/20",
        "103.21.244.0/22",
        "103.22.200.0/22",
        "103.31.4.0/22",
        "141.101.64.0/18",
        "108.162.192.0/18",
        "190.93.240.0/20",
        "188.114.96.0/20",
        "197.234.240.0/22",
        "198.41.128.0/17",
        "162.158.0.0/15",
        "104.16.0.0/13",
        "104.24.0.0/14",
        "172.64.0.0/13",
        "131.0.72.0/22",
        "2400:cb00::/32",
        "2606:4700::/32",
        "2803:f800::/32",
        "2405:b500::/32",
        "2405:8100::/32",
        "2a06:98c0::/29",
        "2c0f:f248::/32",
    ),
}
"""Named lists of proxy ranges, the same as the TS ``TRUSTED_PROXY_PRESETS``."""


def expand_trusted_proxies(items: list[str]) -> list[str]:
    """The ranges of a ``trusted_proxies`` list: each preset name becomes its ranges."""
    return [r for item in items for r in TRUSTED_PROXY_PRESETS.get(item, (item,))]


FORWARD_KEY_MIN = 32
"""The shortest ``http.forward.key``, in characters. TS ``FORWARD_KEY_MIN`` has the same value."""


class ForwardSettings(SectionModel):
    """Section ``http.forward``: the HMAC key of the actor signature and the forward targets.

    ``key`` is the same string on the Node app and the Python app. Its UTF-8 bytes key the
    HMAC-SHA256. None: the process loads, and each verify raises ``http.forward.key``, as the
    TS forward step does. ``targets`` maps ``<app>.<process>`` to a base URL.
    """

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)
    ts_keys = frozenset({"auth", "drivers"})

    key: Annotated[SecretStr, Field(min_length=FORWARD_KEY_MIN)] | None = None
    targets: dict[str, str] = {}


class HealthSettings(SectionModel):
    """Section ``http.health``: the health route ``GET <path>``, the same keys as the TS section.

    ``cache_ms`` keeps the check results, so a flood of calls runs the checks once per window.
    """

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    enabled: bool = True
    path: str = Field(default="/health", pattern=r"^/[^?#]*$")
    cache_ms: int = Field(default=1_000, ge=0, le=60_000)


class TraceSettings(SectionModel):
    """Section ``http.trace``, the same key as the TS section. ``accept`` says whose
    ``traceparent`` and ``x-request-id`` a request continues: ``proxy`` (a peer in
    ``trusted_proxies``), ``always`` or ``never``."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    accept: Literal["proxy", "always", "never"] = "proxy"


def _check_ranges(items: list[str]) -> list[str]:
    for item in expand_trusted_proxies(items):
        ipaddress.ip_network(item, strict=False)
    return items


class ClientIpHeaderSettings(SectionModel):
    """Section ``http.clientIpHeader``, the same keys as the TS section.

    ``name`` is a header that holds the client address, such as ``cf-connecting-ip``. The client
    address comes from it only when the direct peer is in ``peers``: addresses, CIDR ranges or
    presets.
    """

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    name: str = Field(pattern=r"^[a-z0-9-]+$")
    peers: list[str] = Field(min_length=1)

    @field_validator("peers")
    @classmethod
    def _ranges(cls, value: list[str]) -> list[str]:
        return _check_ranges(value)


class HttpSettings(SectionModel):
    """``trusted_proxies``: addresses, CIDR ranges or presets (``cloudflare``) of proxies.

    ``client_ip_header``: a header that holds the client address, read from its peers only.

    ``forward``: the forward route settings. None: ``current_actor``, ``require`` and
    ``ForwardGuard.from_settings`` raise ``http.forward.unconfigured``.
    """

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)
    ts_keys = frozenset(
        {
            "admission",
            "bodyLimit",
            "bodyLimitRefusal",
            "client",
            "cors",
            "corsRules",
            "csrf",
            "csrfOrigin",
            "forwardedHost",
            "origin",
            "routes",
            "securityHeaders",
            "server",
            "storage",
            "strictPath",
            "timeoutMs",
            "version",
        }
    )

    trusted_proxies: list[str] = []
    client_ip_header: ClientIpHeaderSettings | None = None
    forward: ForwardSettings | None = None
    health: HealthSettings = HealthSettings()
    trace: TraceSettings = TraceSettings()

    @field_validator("trusted_proxies")
    @classmethod
    def _ranges(cls, value: list[str]) -> list[str]:
        return _check_ranges(value)
