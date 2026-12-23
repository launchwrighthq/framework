"""``safe_fetch``: an httpx request with the SSRF and DNS rebinding guard of ``safeFetch``."""

import asyncio
import socket
import ssl
from collections.abc import Awaitable, Callable, Iterable, Mapping
from typing import Literal

import httpcore
import httpx
from launchwright.http.services.address import IpAddress, is_blocked_address, parse_ip
from launchwright.kernel import LaunchwrightError

LookupFn = Callable[[str], Awaitable[list[str]]]
"""Resolves a host name to its addresses."""

MAX_REDIRECTS = 5
DEFAULT_PORTS: tuple[int, ...] = (80, 443)
"""The ports that a URL may name when the call gives no ``ports``."""
DEFAULT_MAX_BYTES = 10 * 1024 * 1024
"""The largest response body when the call gives no ``max_bytes``."""
DEFAULT_TIMEOUT_MS = 10_000
"""The deadline of the whole fetch (DNS, each hop and the body) when the call gives no
``timeout_ms``."""
_REDIRECTS = frozenset({301, 302, 303, 307, 308})
_CREDENTIAL_HEADERS = ("authorization", "cookie", "proxy-authorization")


async def default_lookup(host: str) -> list[str]:
    """All addresses of a host name, from ``getaddrinfo``."""
    infos = await asyncio.get_running_loop().getaddrinfo(host, None, type=socket.SOCK_STREAM)
    return list(dict.fromkeys(str(info[4][0]) for info in infos))


def _blocked(url: httpx.URL, reason: str, **context: object) -> LaunchwrightError:
    return LaunchwrightError(
        "http.fetch.blocked",
        f"safe_fetch refused {url.scheme}://{url.host}: {reason}",
        context={"host": url.host, **context},
    )


class _PinnedBackend(httpcore.AsyncNetworkBackend):
    """Connects to the checked address, so DNS cannot change between check and connect."""

    def __init__(self, address: str) -> None:
        self._address = address
        self._inner = httpcore.AnyIOBackend()

    async def connect_tcp(
        self,
        host: str,
        port: int,
        timeout: float | None = None,
        local_address: str | None = None,
        socket_options: Iterable[httpcore.SOCKET_OPTION] | None = None,
    ) -> httpcore.AsyncNetworkStream:
        return await self._inner.connect_tcp(
            self._address,
            port,
            timeout=timeout,
            local_address=local_address,
            socket_options=socket_options,
        )

    async def connect_unix_socket(
        self,
        path: str,
        timeout: float | None = None,
        socket_options: Iterable[httpcore.SOCKET_OPTION] | None = None,
    ) -> httpcore.AsyncNetworkStream:
        raise LaunchwrightError(
            "http.fetch.blocked", "safe_fetch does not connect to a unix socket"
        )

    async def sleep(self, seconds: float) -> None:
        await self._inner.sleep(seconds)


class _PinnedTransport(httpx.AsyncHTTPTransport):
    """An httpx transport whose connections go to one address. TLS still checks the host name."""

    def __init__(self, address: str) -> None:
        super().__init__(trust_env=False)
        self._pool = httpcore.AsyncConnectionPool(
            ssl_context=ssl.create_default_context(),
            network_backend=_PinnedBackend(address),
        )


async def _resolve(
    url: httpx.URL, lookup: LookupFn, is_blocked: Callable[[IpAddress], bool] | None
) -> str:
    literal = parse_ip(url.host)
    if literal is not None:
        found = [str(literal)]
    else:
        try:
            found = await lookup(url.host)
        except OSError as e:
            raise LaunchwrightError(
                "http.fetch.dns",
                f"safe_fetch cannot resolve {url.host}",
                context={"host": url.host},
            ) from e
    if not found:
        raise LaunchwrightError(
            "http.fetch.dns", f"{url.host} has no address", context={"host": url.host}
        )
    addresses: list[IpAddress] = []
    for text in found:
        ip = parse_ip(text)
        if ip is None:
            raise _blocked(url, f'the resolver gave the bad address "{text}"')
        addresses.append(ip)
    if is_blocked is not None:
        for ip in addresses:
            if is_blocked(ip):
                raise _blocked(
                    url,
                    f"{ip} is a loopback, private, link-local or reserved address",
                    address=str(ip),
                )
    return str(addresses[0])


def _check_shape(url: httpx.URL, ports: frozenset[int] | None) -> None:
    """Refuse another scheme, credentials, or a port outside ``ports``. None allows any port."""
    if url.scheme not in ("http", "https"):
        raise _blocked(url, f"the scheme {url.scheme}: is not http or https")
    if url.userinfo:
        raise _blocked(url, "the URL has credentials")
    port = url.port or (443 if url.scheme == "https" else 80)
    if ports is not None and port not in ports:
        raise _blocked(url, f"the port {port} is not in the allow list", port=port)


async def check_public_url(
    url: str,
    *,
    lookup: LookupFn | None = None,
    is_blocked: Callable[[IpAddress], bool] | None = None,
    ports: Iterable[int] | Literal["any"] = DEFAULT_PORTS,
    timeout_ms: int = DEFAULT_TIMEOUT_MS,
) -> None:
    """Check a URL with the rules of ``safe_fetch`` and send no request.

    Every address of the host must be public. It raises ``http.fetch.blocked``,
    ``http.fetch.dns`` or ``http.fetch.timeout``. DNS can change after the check, so a later
    request still goes through ``safe_fetch``.
    """
    try:
        target = httpx.URL(url)
    except httpx.InvalidURL as error:
        raise LaunchwrightError("http.fetch.blocked", "The address is not a URL") from error
    _check_shape(target, None if ports == "any" else frozenset(ports))
    try:
        async with asyncio.timeout(timeout_ms / 1000):
            await _resolve(target, lookup or default_lookup, is_blocked or is_blocked_address)
    except TimeoutError as error:
        raise LaunchwrightError(
            "http.fetch.timeout",
            f"The DNS lookup of {target.host} took longer than {timeout_ms} ms",
            context={"host": target.host, "timeoutMs": timeout_ms},
        ) from error


def _too_large(url: httpx.URL, max_bytes: int) -> LaunchwrightError:
    return LaunchwrightError(
        "http.fetch.too_large",
        f"safe_fetch {url.scheme}://{url.host}{url.path}: the body is over {max_bytes} bytes",
        context={"host": url.host, "maxBytes": max_bytes},
    )


async def _send_capped(
    client: httpx.AsyncClient,
    verb: str,
    url: httpx.URL,
    headers: httpx.Headers,
    content: bytes | str | None,
    max_bytes: int,
) -> httpx.Response:
    """One request whose decoded body is read up to ``max_bytes`` bytes.

    The cap counts the bytes after decompression, so a small gzip body cannot expand past it.
    The answer holds the decoded body without ``Content-Encoding`` and ``Content-Length``, so
    httpx does not decode it again.
    """
    async with client.stream(verb, url, headers=headers, content=content) as res:
        length = res.headers.get("content-length")
        if length is not None and length.isdigit() and int(length) > max_bytes:
            raise _too_large(url, max_bytes)
        chunks: list[bytes] = []
        seen = 0
        async for chunk in res.aiter_bytes():
            seen += len(chunk)
            if seen > max_bytes:
                raise _too_large(url, max_bytes)
            chunks.append(chunk)
    decoded = httpx.Headers(res.headers)
    decoded.pop("content-encoding", None)
    decoded.pop("content-length", None)
    return httpx.Response(
        res.status_code, headers=decoded, content=b"".join(chunks), request=res.request
    )


async def safe_fetch(
    url: str,
    *,
    method: str = "GET",
    headers: Mapping[str, str] | None = None,
    content: bytes | str | None = None,
    allow_private: bool = False,
    follow_redirects: bool = True,
    max_redirects: int = MAX_REDIRECTS,
    timeout_ms: int = DEFAULT_TIMEOUT_MS,
    lookup: LookupFn | None = None,
    is_blocked: Callable[[IpAddress], bool] | None = None,
    ports: Iterable[int] = DEFAULT_PORTS,
    max_bytes: int = DEFAULT_MAX_BYTES,
    connect_timeout_ms: int | None = None,
) -> httpx.Response:
    """Send one request with the address rules of the TS ``safeFetch``.

    It refuses any host that is or resolves to a loopback, private, link-local, CGNAT or reserved
    address, resolves each host once and connects to that address, and follows at most 5
    redirects with a new check per hop. Credential headers are dropped when a redirect leaves the
    origin. A URL may name only a port of ``ports``. A body longer than ``max_bytes`` raises
    ``http.fetch.too_large``. ``allow_private=True`` turns the address and the port checks off.
    The response body is read before return. The whole fetch has ``timeout_ms``, else it raises
    ``http.fetch.timeout``. ``connect_timeout_ms`` bounds the TCP connect and the TLS handshake of
    each hop, and a slower connect raises ``http.fetch.timeout`` too. Unset, only ``timeout_ms``
    bounds the connect.
    """
    if connect_timeout_ms is not None and not 0 < connect_timeout_ms < float("inf"):
        raise LaunchwrightError(
            "http.fetch.invalid",
            f"safe_fetch connect_timeout_ms must be a positive number, got {connect_timeout_ms}",
            context={"connectTimeoutMs": connect_timeout_ms},
        )
    target = httpx.URL(url)
    try:
        async with asyncio.timeout(timeout_ms / 1000):
            return await _fetch_hops(
                target,
                verb=method.upper(),
                headers=httpx.Headers(headers or {}),
                content=content,
                limit=min(max(0, max_redirects), MAX_REDIRECTS) if follow_redirects else -1,
                resolve=lookup or default_lookup,
                check=None if allow_private else (is_blocked or is_blocked_address),
                ports=None if allow_private else frozenset(ports),
                max_bytes=max_bytes,
                connect_timeout_ms=connect_timeout_ms,
            )
    except TimeoutError as error:
        raise LaunchwrightError(
            "http.fetch.timeout",
            f"safe_fetch {method.upper()} {target.scheme}://{target.host}{target.path} "
            f"took longer than {timeout_ms} ms",
            context={"host": target.host, "timeoutMs": timeout_ms},
        ) from error


async def _fetch_hops(
    current: httpx.URL,
    *,
    verb: str,
    headers: httpx.Headers,
    content: bytes | str | None,
    limit: int,
    resolve: LookupFn,
    check: Callable[[IpAddress], bool] | None,
    ports: frozenset[int] | None,
    max_bytes: int,
    connect_timeout_ms: int | None,
) -> httpx.Response:
    """The hops of ``safe_fetch``. ``limit`` -1 follows no redirect; ``ports`` None allows any."""
    body = content
    hdrs = headers
    hop = 0
    timeout = httpx.Timeout(
        None, connect=None if connect_timeout_ms is None else connect_timeout_ms / 1000
    )
    while True:
        _check_shape(current, ports)
        address = await _resolve(current, resolve, check)
        async with httpx.AsyncClient(
            transport=_PinnedTransport(address), follow_redirects=False, timeout=timeout
        ) as client:
            try:
                res = await _send_capped(client, verb, current, hdrs, body, max_bytes)
            except httpx.ConnectTimeout as e:
                raise LaunchwrightError(
                    "http.fetch.timeout",
                    f"safe_fetch {verb} {current.scheme}://{current.host}{current.path} "
                    f"did not connect within {connect_timeout_ms} ms",
                    context={"host": current.host, "connectTimeoutMs": connect_timeout_ms},
                ) from e
            except httpx.HTTPError as e:
                raise LaunchwrightError(
                    "http.fetch.failed",
                    f"safe_fetch {verb} {current.scheme}://{current.host}{current.path} failed",
                    context={"host": current.host},
                ) from e
        location = res.headers.get("location")
        if limit < 0 or res.status_code not in _REDIRECTS or location is None:
            return res
        if hop >= limit:
            raise LaunchwrightError(
                "http.fetch.redirects",
                f"safe_fetch stopped after {limit} redirects",
                context={"host": current.host, "limit": limit},
            )
        nxt = current.join(location)
        if res.status_code == 303 or (res.status_code in (301, 302) and verb == "POST"):
            verb = "HEAD" if verb == "HEAD" else "GET"
            body = None
            hdrs.pop("content-type", None)
            hdrs.pop("content-length", None)
        if (nxt.scheme, nxt.host, nxt.port) != (current.scheme, current.host, current.port):
            for name in _CREDENTIAL_HEADERS:
                hdrs.pop(name, None)
        current = nxt
        hop += 1
