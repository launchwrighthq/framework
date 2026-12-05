"""One provider request with sanitized failures, shared by the HTTP drivers."""

from __future__ import annotations

from typing import Any

import httpx
from launchwright.kernel import LaunchwrightError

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
    client: httpx.Client, method: str, url: str, what: str, *, provider: str, **kwargs: Any
) -> httpx.Response:
    """Send one request. A lost reply to a change is ``uncertain``: it may have taken effect.

    A refused change whose text says that the provider has nothing free is
    ``gpu.provider.capacity``, also on a 5xx: RunPod answers its capacity refusal with a 500.
    A refusal whose text says that the account cannot pay is ``gpu.provider.no_credit``.
    """
    mutation = method != "GET"
    try:
        response = client.request(method, url, **kwargs)
    except httpx.HTTPError as error:
        raise gpu_error(
            UNREACHABLE,
            f"{what}: the provider API did not answer",
            provider=provider,
            uncertain=mutation,
        ) from error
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
    "REFUSED",
    "USER_AGENT",
    "as_float",
    "delete_gone",
    "excerpt",
    "payload",
    "send",
    "status_of",
]
