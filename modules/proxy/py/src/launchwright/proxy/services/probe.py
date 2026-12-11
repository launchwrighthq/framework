"""The probe: one GET per target through a proxy, then a fault scope (rules as on the TS side)."""

from __future__ import annotations

import errno
import ipaddress
import json
import re
from collections.abc import Awaitable, Callable, Mapping, Sequence
from dataclasses import dataclass, replace
from typing import Any, Literal

import httpx
from launchwright.kernel import LaunchwrightError
from launchwright.proxy.drivers.proxy.contract import FaultScope, ProbeResult, Proxy
from launchwright.proxy.services.redact import scrub

#: The default probe target: it answers ``{"ip":"<exit address>"}``.
DEFAULT_PROBE_URL = "https://api.ipify.org/?format=json"
DEFAULT_PROBE_TIMEOUT_MS = 10_000
#: The default probe fetch reads this many bytes of an answer at most. The answer comes through
#: a third-party proxy, so its size is not known.
PROBE_BODY_MAX_BYTES = 4096

#: Sends one GET to ``url`` through ``proxy`` with a timeout in seconds. Tests replace it.
type ProbeFetch = Callable[[str, Proxy, float], Awaitable[httpx.Response]]

type ObservationKind = Literal["exit", "status", "refused", "timeout", "invalid", "error", "fault"]

#: Provider error tokens by the scope that each one sets, such as
#: ``{"PROVIDER": ["TRAFFIC_EXHAUSTED"]}``. The scopes are checked in the order PROVIDER,
#: SESSION, TRANSIENT.
type FaultTokens = Mapping[TokenScope, Sequence[str]]
#: The scopes that a fault token can set.
type TokenScope = Literal["PROVIDER", "SESSION", "TRANSIENT"]

_PROVIDER_STATUSES = frozenset({401, 402, 403, 407})
_STATUS_PREFIX = re.compile(r"^\s*(\d{3})\b")
_ECONNREFUSED = re.compile(r"\bECONNREFUSED\b")
_TOKEN_SCOPES: tuple[TokenScope, ...] = ("PROVIDER", "SESSION", "TRANSIENT")
#: The values of a ``loc=`` line that name no country.
_NO_COUNTRY = frozenset({"XX", "T1"})


@dataclass(frozen=True)
class Observation:
    """What a probe saw, in the words of ``fixtures/cases/shared.json``."""

    kind: ObservationKind
    ip: str | None = None
    status: int | None = None
    via: Literal["proxy", "origin"] | None = None
    #: The exit country, when the target answers one (``country``, ``country_code`` or
    #: ``countryCode`` of JSON, or ``loc=`` of a text answer).
    country: str | None = None
    #: The scope and the token of a ``fault`` observation. Its ``status`` is the status of the
    #: answer that held the token; a token of an error text has none.
    fault: FaultScope | None = None
    token: str | None = None

    @classmethod
    def of(cls, data: dict[str, Any]) -> Observation:
        return cls(
            data["kind"],
            data.get("ip"),
            data.get("status"),
            data.get("via"),
            data.get("country"),
            data.get("fault"),
            data.get("token"),
        )


def fault_token(text: str, tokens: FaultTokens | None) -> Observation | None:
    """The ``fault`` observation of the first token that ``text`` holds as a whole word, in the
    scope order PROVIDER, SESSION, TRANSIENT."""
    for scope in _TOKEN_SCOPES:
        for token in (tokens or {}).get(scope, ()):
            if re.search(rf"(?<![A-Za-z0-9_]){re.escape(token)}(?![A-Za-z0-9_])", text):
                return Observation("fault", fault=scope, token=token)
    return None


async def default_probe_fetch(url: str, proxy: Proxy, timeout: float) -> httpx.Response:
    """GET through the proxy with httpx, and keep the first ``PROBE_BODY_MAX_BYTES`` of the
    body. A ``socks5`` proxy needs ``httpx[socks]``."""
    async with (
        httpx.AsyncClient(proxy=proxy.url(), timeout=timeout) as client,
        client.stream("GET", url) as response,
    ):
        body = bytearray()
        async for chunk in response.aiter_bytes():
            body += chunk
            if len(body) >= PROBE_BODY_MAX_BYTES:
                break
        return httpx.Response(
            response.status_code,
            headers={"content-type": response.headers.get("content-type", "text/plain")},
            content=bytes(body[:PROBE_BODY_MAX_BYTES]),
            request=response.request,
        )


def canonical_ip(text: str) -> str:
    """The canonical text of an address, so that two forms of one IPv6 address compare equal.
    Text that is no address stays as it is."""
    try:
        return str(ipaddress.ip_address(text))
    except ValueError:
        return text


def classify_probe(
    obs: Observation, refused: FaultScope, expected_exit: str | None = None
) -> ProbeResult:
    """The result of an observation. See the TS ``classifyProbe``; the rules are the same."""
    if obs.kind == "exit":
        if expected_exit is not None and obs.ip != canonical_ip(expected_exit):
            reason = f"exit {obs.ip} is not {expected_exit}"
            return ProbeResult(False, "SESSION", obs.ip, reason)
        return ProbeResult(True, exit_ip=obs.ip, country=obs.country)
    if obs.kind == "status":
        status = obs.status or 0
        fault: FaultScope
        if status == 407 or (obs.via == "proxy" and status in _PROVIDER_STATUSES):
            fault = "PROVIDER"
        elif status == 429 or status >= 500 or obs.via == "origin":
            fault = "TRANSIENT"
        else:
            fault = "SESSION"
        return ProbeResult(False, fault, reason=f"{obs.via} status {status}", status=obs.status)
    if obs.kind == "refused":
        return ProbeResult(False, refused, reason="connection refused")
    if obs.kind == "timeout":
        return ProbeResult(False, "TRANSIENT", reason="timeout")
    if obs.kind == "invalid":
        return ProbeResult(False, "TRANSIENT", reason="no exit address in the answer")
    if obs.kind == "fault" and obs.fault is not None:
        reason = f"fault token {obs.token}"
        return ProbeResult(False, obs.fault, reason=reason, token=obs.token, status=obs.status)
    return ProbeResult(False, "TRANSIENT", reason="request failed")


def _refused(error: BaseException) -> bool:
    seen: BaseException | None = error
    for _ in range(6):
        if seen is None:
            return False
        if (
            isinstance(seen, ConnectionRefusedError)
            or getattr(seen, "errno", None) == errno.ECONNREFUSED
        ):
            return True
        text = str(seen)
        if _ECONNREFUSED.search(text) or f"[Errno {errno.ECONNREFUSED}]" in text:
            return True
        seen = seen.__cause__ or seen.__context__
    return False


def _texts(error: BaseException) -> str:
    texts: list[str] = []
    seen: BaseException | None = error
    for _ in range(6):
        if seen is None:
            break
        texts.append(str(seen))
        seen = seen.__cause__ or seen.__context__
    return "\n".join(texts)


def observe_error(error: BaseException, tokens: FaultTokens | None = None) -> Observation:
    """The observation of an error that a request through a proxy raised. A fault token
    comes first."""
    token = fault_token(_texts(error), tokens)
    if token is not None:
        return token
    if isinstance(error, httpx.TimeoutException | TimeoutError):
        return Observation("timeout")
    if isinstance(error, httpx.ProxyError):
        text = str(error)
        status = _STATUS_PREFIX.match(text)
        if status:
            return Observation("status", status=int(status.group(1)), via="proxy")
        if "authentication" in text.lower():
            return Observation("status", status=407, via="proxy")
    if _refused(error):
        return Observation("refused")
    return Observation("error")


def _trace_fields(text: str) -> tuple[str, str | None]:
    """The address and the country of ``key=value`` lines, as
    ``https://1.1.1.1/cdn-cgi/trace`` gives."""
    fields: dict[str, str] = {}
    for line in text.split("\n"):
        key, eq, value = line.partition("=")
        if eq and key.strip():
            fields[key.strip()] = value.strip()
    loc = fields.get("loc", "").upper()
    country = loc if len(loc) == 2 and loc.isalpha() and loc not in _NO_COUNTRY else None
    return fields.get("ip", ""), country


def observe_response(response: httpx.Response, tokens: FaultTokens | None = None) -> Observation:
    """The observation of a target answer: ``{"ip":"..."}``, ``key=value`` lines with ``ip=``
    and ``loc=``, or a plain address. A fault token in the body of a non-2xx answer comes
    first."""
    failed = not 200 <= response.status_code <= 299
    if failed and tokens is not None:
        token = fault_token(response.text[:4096], tokens)
        if token is not None:
            return replace(token, status=response.status_code)
    if response.status_code == 407:
        return Observation("status", status=407, via="proxy")
    if failed:
        return Observation("status", status=response.status_code, via="origin")
    text = response.text[:4096].strip()
    ip: object = text
    country: str | None = None
    if text.startswith("{"):
        try:
            body = json.loads(text)
            ip = body.get("ip")
        except (ValueError, AttributeError):
            return Observation("invalid")
        country = _country(body)
    elif "=" in text:
        ip, country = _trace_fields(text)
    try:
        return Observation("exit", ip=str(ipaddress.ip_address(str(ip))), country=country)
    except ValueError:
        return Observation("invalid")


def _country(body: dict[str, Any]) -> str | None:
    for key in ("country", "country_code", "countryCode"):
        value = body.get(key)
        if isinstance(value, str) and len(value) == 2 and value.isalpha():
            return value.upper()
    return None


async def _probe_one(
    proxy: Proxy,
    url: str,
    *,
    fetch: ProbeFetch,
    timeout_ms: int,
    refused: FaultScope,
    expected_exit: str | None,
    ipv4: bool,
    tokens: FaultTokens | None,
) -> ProbeResult:
    try:
        response = await fetch(url, proxy, timeout_ms / 1000)
        obs = observe_response(response, tokens)
    except (httpx.HTTPError, OSError) as e:
        obs = observe_error(e, tokens)
    result = classify_probe(obs, refused, expected_exit)
    ip = result.exit_ip
    if result.ok and ipv4 and ip is not None and ipaddress.ip_address(ip).version == 6:
        return ProbeResult(False, "SESSION", ip, f"exit {ip} is not IPv4")
    return result


async def probe_through(
    proxy: Proxy,
    *,
    fetch: ProbeFetch,
    url: str | Sequence[str],
    timeout_ms: int,
    refused: FaultScope,
    expected_exit: str | None = None,
    ipv4: bool = False,
    tokens: FaultTokens | None = None,
) -> ProbeResult:
    """Probe one proxy: one GET per target of ``url`` in order, each through
    ``classify_probe``. The first failed answer ends the probe. Answers that pass must give one
    exit address, else the result is SESSION; the first answer that names a country gives the
    country. With ``ipv4``, an IPv6 exit is SESSION. A fault that a token of ``tokens`` set
    names the token in ``token``, and a fault of an HTTP status names it in ``status``. Never
    raises for a network failure."""
    urls = [url] if isinstance(url, str) else list(url)
    if not urls:
        raise LaunchwrightError("proxy.probe.invalid", "probe_through needs a target URL")
    exits: list[str] = []
    country: str | None = None
    for target in urls:
        result = await _probe_one(
            proxy,
            target,
            fetch=fetch,
            timeout_ms=timeout_ms,
            refused=refused,
            expected_exit=expected_exit,
            ipv4=ipv4,
            tokens=tokens,
        )
        if not result.ok:
            if result.reason is None:
                return result
            return replace(result, reason=scrub(result.reason, [proxy.secret()]))
        exits.append(result.exit_ip or "")
        country = country or result.country
    other = next((ip for ip in exits if ip != exits[0]), None)
    if other is not None:
        return ProbeResult(False, "SESSION", reason=f"origins disagree: {exits[0]}, {other}")
    return ProbeResult(True, exit_ip=exits[0], country=country)
