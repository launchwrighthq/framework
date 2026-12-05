"""The IPv4 dial address of a gateway lease (``dialIpv4``): the first global address of the host.

TS twin: ``dial.mts``.
"""

from __future__ import annotations

import asyncio
import ipaddress
import socket
from collections.abc import Awaitable, Callable, Iterable, Sequence

from launchwright.proxy.drivers.proxy.contract import ProxyFault

#: The IPv4 ranges that a dial address skips: this network, private, shared, loopback,
#: link-local, multicast and reserved. ``fixtures/cases/shared.json`` holds the same list.
NON_GLOBAL_IPV4: tuple[str, ...] = (
    "0.0.0.0/8",
    "10.0.0.0/8",
    "100.64.0.0/10",
    "127.0.0.0/8",
    "169.254.0.0/16",
    "172.16.0.0/12",
    "192.168.0.0/16",
    "224.0.0.0/4",
    "240.0.0.0/4",
)
_SKIPPED = tuple(ipaddress.IPv4Network(r) for r in NON_GLOBAL_IPV4)

#: Gives the IPv4 addresses of a host in the answer order. Tests pass a fake.
type DialResolve = Callable[[str], Awaitable[Sequence[str]]]


async def system_resolve(host: str) -> list[str]:
    """The system resolver: ``loop.getaddrinfo`` with ``AF_INET``."""
    infos = await asyncio.get_running_loop().getaddrinfo(
        host, None, family=socket.AF_INET, type=socket.SOCK_STREAM
    )
    return list(dict.fromkeys(str(info[4][0]) for info in infos))


def _global(address: str) -> bool:
    try:
        ip = ipaddress.IPv4Address(address)
    except ValueError:
        return False
    return not any(ip in network for network in _SKIPPED)


def pick_dial_ipv4(addresses: Iterable[str]) -> str | None:
    """The first global unicast IPv4 address of ``addresses``, in their order."""
    return next((a for a in addresses if _global(a)), None)


async def dial_address(host: str, resolve: DialResolve) -> str:
    """The dial address of ``host``. Raise ``proxy.gateway.resolve``: TRANSIENT when the
    resolver gives no answer, PROVIDER when it gives only addresses that are not global."""
    try:
        addresses = list(await resolve(host))
    except OSError as error:
        raise ProxyFault(
            "proxy.gateway.resolve",
            f"The gateway {host} has no IPv4 address",
            "TRANSIENT",
            context={"host": host},
        ) from error
    if not addresses:
        raise ProxyFault(
            "proxy.gateway.resolve",
            f"The gateway {host} has no IPv4 address",
            "TRANSIENT",
            context={"host": host},
        )
    picked = pick_dial_ipv4(addresses)
    if picked is None:
        raise ProxyFault(
            "proxy.gateway.resolve",
            f"The gateway {host} has no global IPv4 address",
            "PROVIDER",
            context={"host": host, "addresses": len(addresses)},
        )
    return picked
