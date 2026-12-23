"""The public API of launchwright-http: FastAPI glue, safe_fetch and rate_limit."""

from typing import TYPE_CHECKING, Any

from launchwright.http.provider import HttpProvider
from launchwright.http.services.address import (
    BLOCKED_RANGES,
    IpAddress,
    is_blocked_address,
    parse_ip,
)
from launchwright.http.services.answers import install_errors
from launchwright.http.services.app import (
    RELEASE_HEADER,
    RequestScopeMiddleware,
    client_ip,
    create_app,
    request_container,
)
from launchwright.http.services.errors import HttpError
from launchwright.http.services.forward import (
    ACTOR_HEADER,
    SIGNATURE_HEADER,
    ForwardActor,
    sign_actor,
    verify_actor,
)
from launchwright.http.services.health import HealthMiddleware
from launchwright.http.services.metrics import (
    REQUESTS_METRIC,
    CounterSink,
    install_metrics,
    status_class,
)
from launchwright.http.services.rate import (
    InlineRate,
    MemoryRateStore,
    Rate,
    RateHit,
    RateStore,
    inline_rate_of,
    parse_rate,
    rate_limit,
)
from launchwright.http.services.rate_register import (
    RegisteredRate,
    check_rate_register,
    rate_register,
)
from launchwright.http.services.safe_fetch import (
    LookupFn,
    check_public_url,
    default_lookup,
    safe_fetch,
)
from launchwright.http.services.trace import (
    REQUEST_ID_HEADER,
    TRACEPARENT_HEADER,
    TraceMiddleware,
    request_trace,
)
from launchwright.http.settings import (
    FORWARD_KEY_MIN,
    ClientIpHeaderSettings,
    ForwardSettings,
    HealthSettings,
    HttpSettings,
    TraceSettings,
)

if TYPE_CHECKING:
    from launchwright.http.services.guard import ForwardGuard


def __getattr__(name: str) -> Any:
    """``ForwardGuard`` on its first read: only its module needs the ``rbac`` extra."""
    if name == "ForwardGuard":
        from launchwright.http.services.guard import ForwardGuard

        return ForwardGuard
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")


__all__ = [
    "ACTOR_HEADER",
    "BLOCKED_RANGES",
    "FORWARD_KEY_MIN",
    "RELEASE_HEADER",
    "REQUESTS_METRIC",
    "REQUEST_ID_HEADER",
    "SIGNATURE_HEADER",
    "TRACEPARENT_HEADER",
    "ClientIpHeaderSettings",
    "CounterSink",
    "ForwardActor",
    "ForwardGuard",
    "ForwardSettings",
    "HealthMiddleware",
    "HealthSettings",
    "HttpError",
    "HttpProvider",
    "HttpSettings",
    "InlineRate",
    "IpAddress",
    "LookupFn",
    "MemoryRateStore",
    "Rate",
    "RateHit",
    "RateStore",
    "RegisteredRate",
    "RequestScopeMiddleware",
    "TraceMiddleware",
    "TraceSettings",
    "check_public_url",
    "check_rate_register",
    "client_ip",
    "create_app",
    "default_lookup",
    "inline_rate_of",
    "install_errors",
    "install_metrics",
    "is_blocked_address",
    "parse_ip",
    "parse_rate",
    "rate_limit",
    "rate_register",
    "request_container",
    "request_trace",
    "safe_fetch",
    "sign_actor",
    "status_class",
    "verify_actor",
]
