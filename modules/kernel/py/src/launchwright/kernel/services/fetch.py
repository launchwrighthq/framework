"""One request to a provider API, as ``providerRequest`` of the TS kernel ``fetch.mts``.

The caller passes the send function, so the kernel needs no HTTP client. ``urllib_send`` is a
send function on ``urllib`` that follows no redirect. ``client_send(client)`` is one on an
``httpx.AsyncClient``, and ``client_send_sync(client)`` one on an ``httpx.Client``.
``provider_stream`` opens a streamed answer, such as server-sent events, through
``client_stream(client)``; ``provider_stream_sync`` through ``client_stream_sync(client)``.
"""

from __future__ import annotations

import json
import urllib.error
import urllib.request
from collections.abc import AsyncIterator, Awaitable, Callable, Iterator, Mapping, Sequence
from contextlib import (
    AbstractAsyncContextManager,
    AbstractContextManager,
    AsyncExitStack,
    ExitStack,
    asynccontextmanager,
    contextmanager,
)
from dataclasses import dataclass, field
from email.utils import parsedate_to_datetime
from typing import Any, Literal, Protocol
from urllib.parse import urlsplit

from ..clock import Clock, SystemClock
from ..errors import LaunchwrightError
from .http import no_redirect_opener

_TRANSIENT = frozenset({408, 425, 429})
"""The statuses that map to ``<area>.unavailable``, besides every 5xx."""


def safe_url(url: str) -> str:
    """The origin and the path of ``url``. The user, the password, the query and the fragment
    can hold a token or a signature, so they never appear."""
    parts = urlsplit(url)
    if not parts.scheme or not parts.hostname:
        return "(not a URL)"
    host = parts.netloc.rpartition("@")[2]
    return f"{parts.scheme}://{host}{parts.path or '/'}"


def retry_after_ms(value: str | None, now_ms: float) -> int | None:
    """``Retry-After`` in milliseconds: delay seconds or an HTTP date. None when absent or bad."""
    if value is None:
        return None
    text = value.strip()
    if text.isascii() and text.isdigit():
        return int(text) * 1000
    try:
        at = parsedate_to_datetime(text)
    except (TypeError, ValueError):
        return None
    return max(0, int(at.timestamp() * 1000 - now_ms))


def status_suffix(status: int) -> str:
    """The default code suffix of a status outside 2xx: ``redirect`` (3xx), ``auth`` (401, 403),
    ``billing`` (402), ``not-found`` (404), ``refused`` (409, 422), ``unavailable`` (408, 425,
    429, 5xx), else ``http``."""
    if 300 <= status < 400:
        return "redirect"
    if status in (401, 403):
        return "auth"
    if status == 402:
        return "billing"
    if status == 404:
        return "not-found"
    if status in (409, 422):
        return "refused"
    if status in _TRANSIENT or status >= 500:
        return "unavailable"
    return "http"


@dataclass(frozen=True)
class ProviderCall:
    """The request. ``json`` (not None) is sent as JSON; else ``body`` is sent as it is."""

    url: str
    method: str = "GET"
    headers: Mapping[str, str] = field(default_factory=dict)
    body: str | bytes | None = None
    json: Any = None


@dataclass(frozen=True)
class ProviderFetchInit:
    """What a send function gets besides the URL. It must not follow a redirect."""

    method: str
    headers: dict[str, str]
    body: bytes | None
    timeout_s: float | None


class ProviderAnswer(Protocol):
    """The answer of a send function. ``httpx.Response`` has this shape."""

    @property
    def status_code(self) -> int: ...
    @property
    def headers(self) -> Mapping[str, str]: ...
    @property
    def text(self) -> str: ...


type ProviderSend = Callable[[str, ProviderFetchInit], ProviderAnswer]
type ProviderSendAsync = Callable[[str, ProviderFetchInit], Awaitable[ProviderAnswer]]


class RequestClient(Protocol):
    """The ``request`` method of ``httpx.AsyncClient`` that ``client_send`` calls."""

    async def request(
        self,
        method: str,
        url: str,
        *,
        headers: Mapping[str, str],
        content: bytes | None,
        timeout: float | None,
        follow_redirects: bool,
    ) -> ProviderAnswer: ...


def client_send(client: RequestClient) -> ProviderSendAsync:
    """A send function over ``client``, such as an ``httpx.AsyncClient``. It follows no redirect."""

    async def send(url: str, init: ProviderFetchInit) -> ProviderAnswer:
        return await client.request(
            init.method,
            url,
            headers=init.headers,
            content=init.body,
            timeout=init.timeout_s,
            follow_redirects=False,
        )

    return send


class SyncRequestClient(Protocol):
    """The ``request`` method of ``httpx.Client`` that ``client_send_sync`` calls."""

    def request(
        self,
        method: str,
        url: str,
        *,
        headers: Mapping[str, str],
        content: bytes | None,
        follow_redirects: bool,
        timeout: float = ...,
    ) -> ProviderAnswer: ...


def _timeout(init: ProviderFetchInit) -> dict[str, float]:
    """The ``timeout`` keyword of a blocking client call. With no ``timeout_ms`` the client's
    own timeout stands: ``httpx`` reads ``timeout=None`` as no limit at all."""
    return {} if init.timeout_s is None else {"timeout": init.timeout_s}


def client_send_sync(client: SyncRequestClient) -> ProviderSend:
    """A send function over ``client``, such as an ``httpx.Client``. It follows no redirect."""

    def send(url: str, init: ProviderFetchInit) -> ProviderAnswer:
        return client.request(
            init.method,
            url,
            headers=init.headers,
            content=init.body,
            follow_redirects=False,
            **_timeout(init),
        )

    return send


class StreamAnswer(Protocol):
    """The streamed answer of a stream function. ``httpx.Response`` has this shape."""

    @property
    def status_code(self) -> int: ...
    @property
    def headers(self) -> Mapping[str, str]: ...
    async def aread(self) -> bytes: ...
    def aiter_lines(self) -> AsyncIterator[str]: ...


type ProviderStreamSend = Callable[
    [str, ProviderFetchInit], AbstractAsyncContextManager[StreamAnswer]
]


class StreamClient(Protocol):
    """The ``stream`` method of ``httpx.AsyncClient`` that ``client_stream`` calls."""

    def stream(
        self,
        method: str,
        url: str,
        *,
        headers: Mapping[str, str],
        content: bytes | None,
        timeout: float | None,
        follow_redirects: bool,
    ) -> AbstractAsyncContextManager[StreamAnswer]: ...


def client_stream(client: StreamClient) -> ProviderStreamSend:
    """A stream function over ``client``, such as an ``httpx.AsyncClient``. No redirect."""

    def open_stream(url: str, init: ProviderFetchInit) -> AbstractAsyncContextManager[StreamAnswer]:
        return client.stream(
            init.method,
            url,
            headers=init.headers,
            content=init.body,
            timeout=init.timeout_s,
            follow_redirects=False,
        )

    return open_stream


class SyncStreamAnswer(Protocol):
    """The blocking form of ``StreamAnswer``. ``httpx.Response`` has this shape."""

    @property
    def status_code(self) -> int: ...
    @property
    def headers(self) -> Mapping[str, str]: ...
    def read(self) -> bytes: ...
    def iter_lines(self) -> Iterator[str]: ...


type ProviderStreamSendSync = Callable[
    [str, ProviderFetchInit], AbstractContextManager[SyncStreamAnswer]
]


class SyncStreamClient(Protocol):
    """The ``stream`` method of ``httpx.Client`` that ``client_stream_sync`` calls."""

    def stream(
        self,
        method: str,
        url: str,
        *,
        headers: Mapping[str, str],
        content: bytes | None,
        follow_redirects: bool,
        timeout: float = ...,
    ) -> AbstractContextManager[SyncStreamAnswer]: ...


def client_stream_sync(client: SyncStreamClient) -> ProviderStreamSendSync:
    """A blocking stream function over ``client``, such as an ``httpx.Client``. No redirect."""

    def open_stream(url: str, init: ProviderFetchInit) -> AbstractContextManager[SyncStreamAnswer]:
        return client.stream(
            init.method,
            url,
            headers=init.headers,
            content=init.body,
            follow_redirects=False,
            **_timeout(init),
        )

    return open_stream


@dataclass(frozen=True)
class ProviderResponse:
    status: int
    headers: Mapping[str, str]
    body: Any


@dataclass(frozen=True)
class ProviderOptions:
    """``area`` is the code prefix, such as ``deploy.server``. ``supplier`` starts the message.
    ``allow`` lists statuses outside 2xx that return. ``classify`` replaces ``status_suffix``.
    ``expect="raw"`` gives the answer of the send function as the body, unread, for a caller that
    needs its bytes or headers."""

    area: str
    supplier: str
    what: str | None = None
    allow: Sequence[int] = ()
    expect: Literal["json", "text", "raw"] = "json"
    accept: str = "application/json"
    timeout_ms: int | None = None
    clock: Clock | None = None
    classify: Callable[[int], str] | None = None


@dataclass(frozen=True)
class _TextAnswer:
    status_code: int
    headers: Mapping[str, str]
    text: str


def urllib_send(url: str, init: ProviderFetchInit) -> ProviderAnswer:
    """A send function on ``urllib`` that follows no redirect. A non-2xx answer returns."""
    request = urllib.request.Request(url, data=init.body, headers=init.headers, method=init.method)
    try:
        with no_redirect_opener().open(request, timeout=init.timeout_s) as res:
            text = res.read().decode("utf-8", errors="replace")
            return _TextAnswer(res.status, dict(res.headers.items()), text)
    except urllib.error.HTTPError as error:
        text = error.read().decode("utf-8", errors="replace")
        return _TextAnswer(error.code, dict(error.headers.items()), text)


def _init(call: ProviderCall, o: ProviderOptions) -> ProviderFetchInit:
    headers = {"accept": o.accept}
    body = call.body.encode("utf-8") if isinstance(call.body, str) else call.body
    if call.json is not None:
        headers["content-type"] = "application/json"
        body = json.dumps(call.json, separators=(",", ":")).encode("utf-8")
    headers.update(call.headers)
    timeout = o.timeout_ms / 1000 if o.timeout_ms is not None else None
    return ProviderFetchInit(call.method, headers, body, timeout)


def _context(call: ProviderCall, o: ProviderOptions) -> dict[str, Any]:
    host = urlsplit(call.url).netloc.rpartition("@")[2] or "(not a URL)"
    return {"supplier": o.supplier, "host": host, **({"what": o.what} if o.what else {})}


def _unreachable(o: ProviderOptions, context: dict[str, Any]) -> LaunchwrightError:
    on = f" on {o.what}" if o.what else ""
    return LaunchwrightError(
        f"{o.area}.unavailable",
        f"{o.supplier}: request to {context['host']} failed{on}",
        context=context,
    )


def _header(headers: Mapping[str, str], name: str) -> str | None:
    return next((v for k, v in headers.items() if k.lower() == name), None)


def _provider_message(text: str) -> str | None:
    """The provider's own error text from a JSON error body, cut to 200 characters."""
    try:
        body = json.loads(text)
    except ValueError:
        return None
    if not isinstance(body, dict):
        return None
    err = body.get("error")
    msg = err if isinstance(err, str) else None
    if msg is None:
        nested = err.get("message") if isinstance(err, dict) else None
        msg = nested if nested is not None else body.get("message")
        if msg is None and isinstance(body.get("errors"), list):
            msg = json.dumps(body["errors"], separators=(",", ":"))
    return msg[:200] if isinstance(msg, str) else None


def _status_error(
    o: ProviderOptions, answer: ProviderAnswer, context: dict[str, Any]
) -> LaunchwrightError:
    status = answer.status_code
    suffix = (o.classify or status_suffix)(status)
    detail = _provider_message(answer.text)
    now_ms = (o.clock or SystemClock()).timestamp() * 1000
    wait = (
        retry_after_ms(_header(answer.headers, "retry-after"), now_ms)
        if suffix == "unavailable"
        else None
    )
    on = f" on {o.what}" if o.what else ""
    shown = f": {detail}" if suffix == "refused" and detail else ""
    extra = {
        "status": status,
        **({"detail": detail} if detail else {}),
        **({"retry_after_ms": wait} if wait is not None else {}),
    }
    return LaunchwrightError(
        f"{o.area}.{suffix}",
        f"{o.supplier}: {context['host']} answered {status}{on}{shown}",
        context={**context, **extra},
    )


def _read(o: ProviderOptions, answer: ProviderAnswer, context: dict[str, Any]) -> ProviderResponse:
    status = answer.status_code
    if not (200 <= status < 300 or status in o.allow):
        raise _status_error(o, answer, context)
    if o.expect == "raw":
        return ProviderResponse(status, answer.headers, answer)
    text = answer.text
    if o.expect == "text":
        return ProviderResponse(status, answer.headers, text)
    if text.strip() == "":
        return ProviderResponse(status, answer.headers, None)
    try:
        return ProviderResponse(status, answer.headers, json.loads(text))
    except ValueError as error:
        raise LaunchwrightError(
            f"{o.area}.read",
            f"{o.supplier}: {context['host']} answered {status} with a body that is not JSON",
            context={**context, "status": status},
        ) from error


def provider_request(
    send: ProviderSend, call: ProviderCall, o: ProviderOptions
) -> ProviderResponse:
    """Send one request to a provider API through ``send``, which follows no redirect.

    Errors are ``LaunchwrightError`` ``<area>.<suffix>`` (see ``status_suffix``),
    ``<area>.unavailable`` for no answer and ``<area>.read`` for a body that is not JSON. A
    message and the context hold the supplier, the host and the status, never the URL, a header
    or the body.
    """
    context = _context(call, o)
    try:
        answer = send(call.url, _init(call, o))
    except Exception as error:
        raise _unreachable(o, context) from error
    return _read(o, answer, context)


async def provider_request_async(
    send: ProviderSendAsync, call: ProviderCall, o: ProviderOptions
) -> ProviderResponse:
    """``provider_request`` with an async send function, such as ``httpx.AsyncClient``."""
    context = _context(call, o)
    try:
        answer = await send(call.url, _init(call, o))
    except Exception as error:
        raise _unreachable(o, context) from error
    return _read(o, answer, context)


@asynccontextmanager
async def provider_stream(
    send: ProviderStreamSend, call: ProviderCall, o: ProviderOptions
) -> AsyncIterator[StreamAnswer]:
    """Open one streamed request to a provider API through ``send``, which follows no redirect.

    A status that passes (2xx or ``allow``) gives the unread answer; the stream closes when the
    block ends. Any other status reads the body and raises as ``provider_request``. ``expect``
    does not apply.
    """
    context = _context(call, o)
    async with AsyncExitStack() as stack:
        try:
            answer = await stack.enter_async_context(send(call.url, _init(call, o)))
            status = answer.status_code
            passes = 200 <= status < 300 or status in o.allow
            text = "" if passes else (await answer.aread()).decode("utf-8", errors="replace")
        except Exception as error:
            raise _unreachable(o, context) from error
        if not passes:
            raise _status_error(o, _TextAnswer(status, answer.headers, text), context)
        yield answer


@contextmanager
def provider_stream_sync(
    send: ProviderStreamSendSync, call: ProviderCall, o: ProviderOptions
) -> Iterator[SyncStreamAnswer]:
    """The blocking form of ``provider_stream``, with the same statuses and errors."""
    context = _context(call, o)
    with ExitStack() as stack:
        try:
            answer = stack.enter_context(send(call.url, _init(call, o)))
            status = answer.status_code
            passes = 200 <= status < 300 or status in o.allow
            text = "" if passes else answer.read().decode("utf-8", errors="replace")
        except Exception as error:
            raise _unreachable(o, context) from error
        if not passes:
            raise _status_error(o, _TextAnswer(status, answer.headers, text), context)
        yield answer
