"""One provider request with sanitized failures, shared by the HTTP drivers.

Each request goes through ``provider_request`` of the kernel, which follows no redirect.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

import httpx
from launchwright.kernel import (
    LaunchwrightError,
    ProviderCall,
    ProviderOptions,
    client_send_sync,
    provider_request,
)

from ...services.errors import (
    BAD_REPLY,
    CAPACITY,
    KEY_INVALID,
    KEY_TEXT,
    NO_CREDIT,
    REFUSED,
    UNREACHABLE,
    capacity,
    gpu_error,
    no_credit,
    sanitize,
)

#: Cloudflare in front of the RunPod API refuses the default Python user agent (error 1010).
USER_AGENT = "curl/8.0 launchwright-gpu/0.1"

REFUSALS = tuple(range(400, 600))
"""The 4xx and 5xx statuses. ``provider_request`` returns them, and ``send`` reads the text."""

KERNEL_FAILURES = frozenset({"gpu.provider.unavailable", "gpu.provider.redirect"})
"""The codes that ``provider_request`` raises with ``allow=REFUSALS``: no answer, or a 3xx."""


def provider_call(
    method: str, url: str, *, json: Any = None, params: Mapping[str, Any] | None = None
) -> ProviderCall:
    """The kernel call of a request. ``params`` joins the query as ``httpx`` encodes it."""
    target = str(httpx.URL(url, params=params)) if params else url
    return ProviderCall(url=target, method=method, json=json)


def provider_options(provider: str, what: str, **options: Any) -> ProviderOptions:
    """The kernel options of a provider call. The module maps each kernel error itself."""
    return ProviderOptions(area="gpu.provider", supplier=provider, what=what, **options)


def answer_failure(
    error: LaunchwrightError, what: str, *, provider: str, uncertain: bool
) -> LaunchwrightError:
    """The provider error of a call that got no answer, or a redirect that was not followed."""
    if error.code == "gpu.provider.redirect":
        status = error.context.get("status")
        return gpu_error(
            REFUSED,
            f"{what}: the provider answered {status}",
            provider=provider,
            status=status,
        )
    return gpu_error(
        UNREACHABLE,
        f"{what}: the provider API did not answer",
        provider=provider,
        uncertain=uncertain,
    )


def excerpt(response: httpx.Response) -> str:
    """The refusal text of a reply: its JSON ``error``, ``msg`` or ``message``, else the start."""
    try:
        data = response.json()
    except ValueError:
        return sanitize(response.text[:640])
    if isinstance(data, dict):
        for key in ("error", "msg", "message", "detail"):
            value = data.get(key)
            if isinstance(value, str) and value.strip():
                return sanitize(value)
    return ""


def send(
    client: httpx.Client,
    method: str,
    url: str,
    what: str,
    *,
    provider: str,
    json: Any = None,
    params: Mapping[str, Any] | None = None,
) -> httpx.Response:
    """Send one request. A lost reply to a change is ``uncertain``: it may have taken effect.

    A refused change whose text says that the provider has nothing free is
    ``gpu.provider.capacity``, also on a 5xx: RunPod answers its capacity refusal with a 500.
    A refusal whose text says that the account cannot pay is ``gpu.provider.no_credit``.
    """
    mutation = method != "GET"
    call = provider_call(method, url, json=json, params=params)
    options = provider_options(provider, what, allow=REFUSALS, expect="raw", accept="*/*")
    try:
        answer = provider_request(client_send_sync(client), call, options)
    except LaunchwrightError as error:
        raise answer_failure(
            error, what, provider=provider, uncertain=mutation
        ) from (error.__cause__ or error)
    response: httpx.Response = answer.body
    status = response.status_code
    if status in (401, 403):
        raise gpu_error(
            KEY_INVALID,
            f"{what}: the provider refused the API key ({status})",
            provider=provider,
            status=status,
        )
    if status >= 400:
        text = excerpt(response)
        if KEY_TEXT.search(text):
            raise gpu_error(
                KEY_INVALID,
                f"{what}: the provider refused the API key ({status})",
                provider=provider,
                status=status,
            )
        if no_credit(text):
            raise gpu_error(
                NO_CREDIT,
                f"{what}: the provider account has no credit ({status})",
                provider=provider,
                status=status,
                excerpt=text,
            )
        if mutation and capacity(text):
            raise gpu_error(
                CAPACITY,
                f"{what}: the provider has no capacity now ({status})",
                provider=provider,
                status=status,
                excerpt=text,
            )
        raise gpu_error(
            REFUSED,
            f"{what}: the provider answered {status}",
            provider=provider,
            uncertain=status >= 500 and mutation,
            status=status,
            excerpt=text,
        )
    return response


def payload(response: httpx.Response, what: str, *, provider: str) -> Any:
    """The JSON body of a reply. A body that is not JSON is ``gpu.provider.bad_reply``."""
    try:
        return response.json()
    except ValueError as error:
        raise gpu_error(
            BAD_REPLY, f"{what}: the provider reply is not JSON", provider=provider
        ) from error


def as_float(value: Any) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def status_of(error: BaseException) -> int | None:
    """The HTTP status in the context of a provider error, or None."""
    context = getattr(error, "context", None)
    status = context.get("status") if isinstance(context, dict) else None
    return status if isinstance(status, int) else None


def delete_gone(client: httpx.Client, url: str, what: str, *, provider: str) -> None:
    """Send one DELETE. An answer of 404 counts as done: the machine is gone already."""
    try:
        send(client, "DELETE", url, what, provider=provider)
    except LaunchwrightError as error:
        if status_of(error) != 404:
            raise


__all__ = [
    "CAPACITY",
    "KERNEL_FAILURES",
    "REFUSALS",
    "REFUSED",
    "USER_AGENT",
    "answer_failure",
    "as_float",
    "delete_gone",
    "excerpt",
    "payload",
    "provider_call",
    "provider_options",
    "send",
    "status_of",
]
