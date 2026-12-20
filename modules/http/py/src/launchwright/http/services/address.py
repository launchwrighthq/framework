"""IP address checks of ``safe_fetch``: the same ranges as the TS ``BLOCKED_RANGES``."""

import ipaddress
from typing import Literal

IpAddress = ipaddress.IPv4Address | ipaddress.IPv6Address

BLOCKED_RANGES: tuple[ipaddress.IPv4Network | ipaddress.IPv6Network, ...] = tuple(
    ipaddress.ip_network(r)
    for r in (
        "0.0.0.0/8",
        "10.0.0.0/8",
        "100.64.0.0/10",
        "127.0.0.0/8",
        "169.254.0.0/16",
        "172.16.0.0/12",
        "192.0.0.0/24",
        "192.0.2.0/24",
        "192.168.0.0/16",
        "198.18.0.0/15",
        "198.51.100.0/24",
        "203.0.113.0/24",
        "224.0.0.0/4",
        "240.0.0.0/4",
        "::/128",
        "::1/128",
        "::ffff:0:0:0/96",
        "64:ff9b:1::/48",
        "100::/64",
        "2001:db8::/32",
        "2002::/16",
        "fc00::/7",
        "fe80::/10",
        "fec0::/10",
        "ff00::/8",
    )
)

_NAT64 = ipaddress.ip_network("64:ff9b::/96")
_COMPATIBLE = ipaddress.ip_network("::/96")
_GLOBAL_UNICAST = ipaddress.ip_network("2000::/3")


def parse_ip(text: str) -> IpAddress | None:
    """Parse an IPv4 or IPv6 address, with brackets or a zone id. ``None`` for other text."""
    s = text[1:-1] if text.startswith("[") and text.endswith("]") else text
    s = s.split("%", 1)[0]
    try:
        return ipaddress.ip_address(s)
    except ValueError:
        return None


def embedded_v4(ip: IpAddress) -> ipaddress.IPv4Address | None:
    """The IPv4 address inside ``::ffff:a.b.c.d``, ``::a.b.c.d`` or NAT64 ``64:ff9b::/96``."""
    if isinstance(ip, ipaddress.IPv4Address):
        return None
    if ip.ipv4_mapped is not None:
        return ip.ipv4_mapped
    low = int(ip) & 0xFFFFFFFF
    if ip in _NAT64 or (ip in _COMPATIBLE and low > 0xFFFF):
        return ipaddress.IPv4Address(low)
    return None


def is_blocked_address(ip: IpAddress, *, ipv6: Literal["any", "global-unicast"] = "any") -> bool:
    """True for a loopback, private, link-local, CGNAT, multicast or reserved address.

    ``ipv6="any"`` checks the IPv4 address inside NAT64 ``64:ff9b::/96`` or ``::a.b.c.d`` as
    IPv4, so a host behind DNS64 still reaches a public IPv4-only host. ``"global-unicast"`` also
    refuses each IPv6 address outside ``2000::/3``, all of ``64:ff9b::/96`` included, and still
    checks an IPv4-mapped ``::ffff:a.b.c.d`` as IPv4.
    """
    if (
        ipv6 == "global-unicast"
        and isinstance(ip, ipaddress.IPv6Address)
        and ip.ipv4_mapped is None
        and ip not in _GLOBAL_UNICAST
    ):
        return True
    check: IpAddress = embedded_v4(ip) or ip
    return any(check.version == r.version and check in r for r in BLOCKED_RANGES)
