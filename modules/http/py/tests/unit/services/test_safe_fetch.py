import asyncio
import gzip
import json
from collections.abc import AsyncIterator, Awaitable, Callable
from pathlib import Path
from typing import Any, Literal

import pytest
from launchwright.http import (
    IpAddress,
    check_public_url,
    is_blocked_address,
    parse_ip,
    safe_fetch,
)
from launchwright.http.services.safe_fetch import (
    DEFAULT_MAX_BYTES,
    DEFAULT_PORTS,
    DEFAULT_TIMEOUT_MS,
)
from launchwright.kernel import LaunchwrightError
from launchwright.testing import sweep


def fake_lookup(
    table: dict[str, list[str]],
) -> tuple[Callable[[str], Awaitable[list[str]]], dict[str, int]]:
    calls: dict[str, int] = {}

    async def lookup(host: str) -> list[str]:
        calls[host] = calls.get(host, 0) + 1
        if host not in table:
            raise OSError(f"ENOTFOUND {host}")
        return table[host]

    return lookup, calls


LOOKUP, _ = fake_lookup(
    {
        "loopback.test": ["127.0.0.1"],
        "ten.test": ["10.1.2.3"],
        "metadata.test": ["169.254.169.254"],
        "mixed.test": ["93.184.216.34", "192.168.1.10"],
        "v6.test": ["::1"],
    }
)

BOMB_BYTES = 10 * 1024 * 1024
"""The decoded size of the gzip body of ``/gzip-bomb``."""


BLOCKED_LITERALS = [
    "http://127.0.0.1/",
    "http://127.1.2.3:8080/",
    "http://10.0.0.1/",
    "http://172.16.0.1/",
    "http://172.31.255.255/",
    "http://192.168.0.1/",
    "http://169.254.169.254/latest/meta-data/",
    "http://100.64.0.1/",
    "http://0.0.0.0/",
    "http://[::1]/",
    "http://[fd00::1]/",
    "http://[fe80::1]/",
    "http://[::ffff:127.0.0.1]/",
    "http://[64:ff9b::a00:1]/",
    "http://[64:ff9b:1::808:808]/",
    "http://[::ffff:0:808:808]/",
]


async def _refused_code(url: str) -> str:
    with pytest.raises(LaunchwrightError) as e:
        await safe_fetch(url, lookup=LOOKUP)
    return e.value.code


def _refuses(url: str) -> None:
    assert asyncio.run(_refused_code(url)) == "http.fetch.blocked"


def test_refuses_blocked_address_literals() -> None:
    sweep(BLOCKED_LITERALS, _refuses)


@pytest.mark.parametrize("host", ["loopback.test", "ten.test", "metadata.test", "v6.test"])
async def test_refuses_a_name_that_resolves_to_a_blocked_address(host: str) -> None:
    with pytest.raises(LaunchwrightError) as e:
        await safe_fetch(f"https://{host}/", lookup=LOOKUP)
    assert e.value.code == "http.fetch.blocked"


async def test_refuses_a_name_when_any_address_is_blocked() -> None:
    with pytest.raises(LaunchwrightError, match=r"192\.168\.1\.10"):
        await safe_fetch("https://mixed.test/", lookup=LOOKUP)


async def test_refuses_other_schemes_credentials_and_wraps_dns_errors() -> None:
    for url in ("ftp://example.com/", "http://user:pw@93.184.216.34/"):
        with pytest.raises(LaunchwrightError) as e:
            await safe_fetch(url, lookup=LOOKUP)
        assert e.value.code == "http.fetch.blocked"
    with pytest.raises(LaunchwrightError) as e:
        await safe_fetch("https://unknown.test/", lookup=LOOKUP)
    assert e.value.code == "http.fetch.dns"


def test_public_addresses_pass_the_check() -> None:
    for a in ("93.184.216.34", "8.8.8.8", "172.32.0.1", "100.128.0.1", "2606:4700::1111"):
        ip = parse_ip(a)
        assert ip is not None
        assert not is_blocked_address(ip)


DOCUMENTATION_LITERALS = [
    "http://192.0.2.10/",
    "http://198.51.100.10/",
    "http://203.0.113.10/",
    "http://[2001:db8::1]/",
    "http://[100::1]/",
    "http://[2002:a00:1::1]/",
]


def test_refuses_documentation_ranges_the_discard_prefix_and_6to4() -> None:
    sweep(DOCUMENTATION_LITERALS, _refuses)


async def test_refuses_a_port_outside_the_allow_list() -> None:
    with pytest.raises(LaunchwrightError) as e:
        await safe_fetch("http://93.184.216.34:6379/", lookup=LOOKUP)
    assert e.value.code == "http.fetch.blocked"
    assert e.value.context["port"] == 6379


# A small HTTP server on 127.0.0.1 plays the public host.


async def _handle(
    reader: asyncio.StreamReader,
    writer: asyncio.StreamWriter,
    seen: list[dict[str, str]],
    port: int,
) -> None:
    head = (await reader.readuntil(b"\r\n\r\n")).decode()
    lines = head.split("\r\n")
    method, target, _ = lines[0].split(" ", 2)
    headers = {
        k.lower(): v.strip() for k, v in (line.split(":", 1) for line in lines[1:] if ":" in line)
    }
    if "content-length" in headers:
        await reader.readexactly(int(headers["content-length"]))
    seen.append(
        {
            "method": method,
            "target": target,
            "host": headers.get("host", ""),
            "auth": headers.get("authorization", ""),
        }
    )
    if target.startswith("/redirect?to="):
        status = "303 See Other" if "status=303" in target else "302 Found"
        location = target.split("to=", 1)[1].split("&", 1)[0].replace("PORT", str(port))
        writer.write(
            f"HTTP/1.1 {status}\r\nlocation: {location}\r\ncontent-length: 0\r\n\r\n".encode()
        )
    elif target.startswith("/sized?bytes="):
        size = int(target.split("=", 1)[1])
        writer.write(b"HTTP/1.1 200 OK\r\ncontent-length: " + str(size).encode() + b"\r\n\r\n")
        writer.write(b"x" * size)
    elif target == "/gzip-bomb":
        packed = gzip.compress(b"\0" * BOMB_BYTES)
        writer.write(
            b"HTTP/1.1 200 OK\r\ncontent-encoding: gzip\r\ncontent-length: "
            + str(len(packed)).encode()
            + b"\r\n\r\n"
            + packed
        )
    elif target == "/loop":
        writer.write(b"HTTP/1.1 302 Found\r\nlocation: /loop\r\ncontent-length: 0\r\n\r\n")
    else:
        body = f"hello {headers.get('host', '')}".encode()
        writer.write(
            b"HTTP/1.1 200 OK\r\ncontent-length: " + str(len(body)).encode() + b"\r\n\r\n" + body
        )
    await writer.drain()
    writer.close()


@pytest.fixture
async def server() -> AsyncIterator[tuple[int, list[dict[str, str]]]]:
    seen: list[dict[str, str]] = []
    port_box = [0]
    srv = await asyncio.start_server(lambda r, w: _handle(r, w, seen, port_box[0]), "127.0.0.1", 0)
    port_box[0] = srv.sockets[0].getsockname()[1]
    async with srv:
        yield port_box[0], seen


def only_local(ip: IpAddress) -> bool:
    """Lets 127.0.0.1 through, so the test server plays the public host."""
    return str(ip) != "127.0.0.1" and is_blocked_address(ip)


async def test_connects_to_the_checked_address_with_the_original_host(
    server: tuple[int, list[dict[str, str]]],
) -> None:
    port, _ = server
    lookup, calls = fake_lookup({"public.test": ["127.0.0.1"]})
    res = await safe_fetch(
        f"http://public.test:{port}/hi", lookup=lookup, is_blocked=only_local, ports=(port,)
    )
    assert res.text == f"hello public.test:{port}"
    assert calls == {"public.test": 1}


async def test_checks_each_redirect_hop(server: tuple[int, list[dict[str, str]]]) -> None:
    port, _ = server
    lookup, calls = fake_lookup({"public.test": ["127.0.0.1"], "internal.test": ["127.0.0.2"]})
    for to in ("http://internal.test:PORT/", "http://169.254.169.254/latest/"):
        with pytest.raises(LaunchwrightError) as e:
            await safe_fetch(
                f"http://public.test:{port}/redirect?to={to}",
                lookup=lookup,
                is_blocked=only_local,
                ports=(port,),
            )
        assert e.value.code == "http.fetch.blocked"
    assert calls["internal.test"] == 1


async def test_follows_at_most_five_redirects(server: tuple[int, list[dict[str, str]]]) -> None:
    port, seen = server
    lookup, _ = fake_lookup({"public.test": ["127.0.0.1"]})
    with pytest.raises(LaunchwrightError) as e:
        await safe_fetch(
            f"http://public.test:{port}/loop", lookup=lookup, is_blocked=only_local, ports=(port,)
        )
    assert e.value.code == "http.fetch.redirects"
    assert len(seen) == 6


async def test_drops_credentials_across_origins_and_turns_303_into_get(
    server: tuple[int, list[dict[str, str]]],
) -> None:
    port, seen = server
    lookup, _ = fake_lookup({"public.test": ["127.0.0.1"], "other.test": ["127.0.0.1"]})
    res = await safe_fetch(
        f"http://public.test:{port}/redirect?to=http://other.test:PORT/done&status=303",
        method="POST",
        content=b"x",
        headers={"authorization": "Bearer abc"},
        lookup=lookup,
        is_blocked=only_local,
        ports=(port,),
    )
    assert res.status_code == 200
    assert [(s["method"], s["auth"]) for s in seen] == [("POST", "Bearer abc"), ("GET", "")]


async def test_allow_private_turns_the_check_off(server: tuple[int, list[dict[str, str]]]) -> None:
    port, _ = server
    lookup, _ = fake_lookup({"internal.test": ["127.0.0.1"]})
    with pytest.raises(LaunchwrightError):
        await safe_fetch(f"http://internal.test:{port}/", lookup=lookup)
    res = await safe_fetch(f"http://internal.test:{port}/", lookup=lookup, allow_private=True)
    assert res.text == f"hello internal.test:{port}"


async def test_refuses_a_body_over_max_bytes(server: tuple[int, list[dict[str, str]]]) -> None:
    port, _ = server
    lookup, _ = fake_lookup({"public.test": ["127.0.0.1"]})
    with pytest.raises(LaunchwrightError) as e:
        await safe_fetch(
            f"http://public.test:{port}/sized?bytes=2048",
            lookup=lookup,
            is_blocked=only_local,
            ports=(port,),
            max_bytes=1024,
        )
    assert e.value.code == "http.fetch.too_large"
    res = await safe_fetch(
        f"http://public.test:{port}/sized?bytes=1024",
        lookup=lookup,
        is_blocked=only_local,
        ports=(port,),
        max_bytes=1024,
    )
    assert len(res.content) == 1024


async def test_counts_max_bytes_after_decompression(
    server: tuple[int, list[dict[str, str]]],
) -> None:
    port, _ = server
    lookup, _ = fake_lookup({"public.test": ["127.0.0.1"]})
    with pytest.raises(LaunchwrightError) as e:
        await safe_fetch(
            f"http://public.test:{port}/gzip-bomb",
            lookup=lookup,
            is_blocked=only_local,
            ports=(port,),
            max_bytes=BOMB_BYTES // 10,
        )
    assert e.value.code == "http.fetch.too_large"


async def test_returns_the_decoded_body_without_its_encoding(
    server: tuple[int, list[dict[str, str]]],
) -> None:
    port, _ = server
    lookup, _ = fake_lookup({"public.test": ["127.0.0.1"]})
    res = await safe_fetch(
        f"http://public.test:{port}/gzip-bomb",
        lookup=lookup,
        is_blocked=only_local,
        ports=(port,),
        max_bytes=BOMB_BYTES,
    )
    assert "content-encoding" not in res.headers
    assert len(res.content) == BOMB_BYTES


DRIFT = Path(__file__).parents[6] / "contracts" / "drift" / "safe-fetch.json"
VECTORS: dict[str, Any] = json.loads(DRIFT.read_text(encoding="utf-8"))


def test_has_the_deadline_the_body_cap_and_the_ports_that_ts_has() -> None:
    defaults = {
        "timeoutMs": DEFAULT_TIMEOUT_MS,
        "maxBytes": DEFAULT_MAX_BYTES,
        "ports": list(DEFAULT_PORTS),
    }
    assert defaults == VECTORS["defaults"]


async def test_ends_a_fetch_whose_lookup_never_answers_with_the_code_that_ts_gives() -> None:
    async def stalled(host: str) -> list[str]:
        await asyncio.Event().wait()
        return []

    with pytest.raises(LaunchwrightError) as caught:
        await safe_fetch(
            "https://stall.test/", lookup=stalled, timeout_ms=VECTORS["stall"]["timeoutMs"]
        )
    assert caught.value.code == VECTORS["stall"]["code"]


@pytest.mark.parametrize("ipv6", ["any", "global-unicast"])
def test_blocks_the_addresses_that_ts_blocks_under_each_ipv6_rule(
    ipv6: Literal["any", "global-unicast"],
) -> None:
    vectors = VECTORS["addresses"][ipv6]

    def blocked(text: str) -> bool:
        ip = parse_ip(text)
        assert ip is not None
        return is_blocked_address(ip, ipv6=ipv6)

    assert [a for a in vectors["blocked"] if not blocked(a)] == []
    assert [a for a in vectors["allowed"] if blocked(a)] == []


async def test_refuses_all_of_nat64_with_the_global_unicast_rule() -> None:
    def strict(ip: IpAddress) -> bool:
        return is_blocked_address(ip, ipv6="global-unicast")

    with pytest.raises(LaunchwrightError) as e:
        await safe_fetch("http://[64:ff9b::808:808]/", lookup=LOOKUP, is_blocked=strict)
    assert e.value.code == "http.fetch.blocked"


async def test_ends_a_tls_handshake_that_outlasts_connect_timeout_ms() -> None:
    """The TCP server accepts and never answers, so the TLS handshake waits."""
    held: list[asyncio.StreamWriter] = []

    async def hold(_: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        held.append(writer)

    srv = await asyncio.start_server(hold, "127.0.0.1", 0)
    port = srv.sockets[0].getsockname()[1]
    lookup, _ = fake_lookup({"public.test": ["127.0.0.1"]})
    try:
        with pytest.raises(LaunchwrightError) as e:
            await safe_fetch(
                f"https://public.test:{port}/",
                lookup=lookup,
                is_blocked=only_local,
                ports=(port,),
                connect_timeout_ms=100,
                timeout_ms=5_000,
            )
        assert (e.value.code, e.value.context["connectTimeoutMs"]) == ("http.fetch.timeout", 100)
    finally:
        for writer in held:
            writer.close()
        srv.close()
        await srv.wait_closed()


async def test_refuses_a_connect_timeout_that_is_not_positive() -> None:
    for bad in (0, -1):
        with pytest.raises(LaunchwrightError) as e:
            await safe_fetch("http://public.test/", lookup=LOOKUP, connect_timeout_ms=bad)
        assert e.value.code == "http.fetch.invalid"

async def _check_code(url: str, **opts: Any) -> str:
    lookup, _calls = fake_lookup(
        {"public.test": ["93.184.216.34"], "mixed.test": ["93.184.216.34", "192.168.1.10"]}
    )
    try:
        await check_public_url(url, lookup=lookup, **opts)
    except LaunchwrightError as error:
        return error.code
    return "ok"


def test_check_public_url_has_the_rules_of_safe_fetch() -> None:
    cases = {
        "https://public.test/a?b=1": "ok",
        "https://mixed.test/": "http.fetch.blocked",
        "http://127.0.0.1/": "http.fetch.blocked",
        "ftp://public.test/": "http.fetch.blocked",
        "https://user:pw@public.test/": "http.fetch.blocked",
        "https://public.test:8443/": "http.fetch.blocked",
        "https://unknown.test/": "http.fetch.dns",
        "http://[::1": "http.fetch.blocked",
        "https://public.test:port/": "http.fetch.blocked",
    }
    assert {url: asyncio.run(_check_code(url)) for url in cases} == cases


async def test_check_public_url_takes_the_ports_of_the_caller() -> None:
    assert await _check_code("https://public.test:8443/", ports=[8443]) == "ok"
    assert await _check_code("https://public.test:9/", ports="any") == "ok"


async def test_check_public_url_ends_a_slow_lookup_at_the_deadline() -> None:
    async def slow(_host: str) -> list[str]:
        await asyncio.Event().wait()
        return []

    with pytest.raises(LaunchwrightError) as e:
        await check_public_url("https://slow.test/", lookup=slow, timeout_ms=5)
    assert e.value.code == "http.fetch.timeout"
