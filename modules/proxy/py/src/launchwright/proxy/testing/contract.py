"""The contract suite of the ``proxy`` driver kind. The cases and names are those of the TS suite;
``fixtures/contract/proxy.cases.json`` lists them.

Use it in a test module: ``test_my_driver = contract_tests(PROXY_CONTRACT, make_driver)``.
A real driver runs on recorded answers that know the identities ``session-1`` to ``session-4``.
"""

from __future__ import annotations

import json
from collections.abc import Awaitable, Callable
from dataclasses import asdict
from typing import Any

from launchwright.kernel import LaunchwrightError, module_fixture
from launchwright.kernel.testing import ContractCase, define_contract
from launchwright.proxy.drivers.proxy.contract import (
    CAPABILITIES,
    PROXY_SCHEMES,
    PROXY_SPEC_VERSION,
    Lease,
    Proxy,
    ProxyProvider,
)

CASES = module_fixture("launchwright.proxy", "contract")


async def _raises(code: str, fn: Callable[[], Awaitable[Any]]) -> None:
    try:
        await fn()
    except LaunchwrightError as e:
        assert e.code == code, f"expected {code}, got {e.code}"
        return
    raise AssertionError(f"expected LaunchwrightError {code}")


def _dialable(d: ProxyProvider, p: Proxy) -> None:
    assert isinstance(p, Proxy)
    assert p.profile == d.profile
    assert p.driver == d.name
    assert p.id
    assert p.scheme in PROXY_SCHEMES
    assert p.host
    assert 1 <= p.port <= 65535


def _check_lease(d: ProxyProvider, lease: Lease, identity: str, sticky: bool) -> None:
    assert lease.id
    assert lease.identity == identity
    assert lease.profile == d.profile
    assert lease.sticky is sticky
    assert lease.created_at.tzinfo is not None
    _dialable(d, lease.proxy)


def known_capabilities(d: ProxyProvider) -> None:
    assert d.capabilities <= CAPABILITIES, d.capabilities
    if d.supports("rotate"):
        assert callable(getattr(d, "rotate", None))
    if d.supports("replace"):
        assert callable(getattr(d, "replace", None))


async def inventory_lists(d: ProxyProvider) -> None:
    items = await d.inventory()
    if not d.supports("inventory"):
        assert items == []
        return
    assert items
    for p in items:
        _dialable(d, p)
    assert len({p.id for p in items}) == len(items), "proxy ids are unique"


async def lease_names(d: ProxyProvider) -> None:
    _check_lease(d, await d.lease("session-1", True), "session-1", True)
    _check_lease(d, await d.lease("session-1", False), "session-1", False)


async def sticky_same(d: ProxyProvider) -> None:
    a = await d.lease("session-1", True)
    b = await d.lease("session-1", True)
    assert b.id == a.id
    assert b.proxy.url() == a.proxy.url()


async def two_identities(d: ProxyProvider) -> None:
    a = await d.lease("session-1", True)
    b = await d.lease("session-2", True)
    assert b.proxy.url() != a.proxy.url()


async def release_twice(d: ProxyProvider) -> None:
    a = await d.lease("session-1", True)
    await d.release(a)
    await d.release(a)
    b = await d.lease("session-1", True)
    assert b.id != a.id
    _check_lease(d, b, "session-1", True)


async def skips_excluded(d: ProxyProvider) -> None:
    a = await d.lease("session-3", True)
    b = await d.lease("session-3", True, exclude=[a.proxy.id])
    assert b.proxy.id != a.proxy.id


async def country_lease(d: ProxyProvider) -> None:
    if not d.supports("country"):
        return
    lease = await d.lease("session-4", True, country="DE")
    assert lease.proxy.country == "DE"


async def refuses_bad_input(d: ProxyProvider) -> None:
    await _raises("proxy.identity.invalid", lambda: d.lease("", True))
    await _raises("proxy.country.invalid", lambda: d.lease("session-1", True, country="Germany"))


async def probe_ok(d: ProxyProvider) -> None:
    lease = await d.lease("session-1", True)
    result = await d.probe(lease.proxy)
    assert result.ok, f"{result.fault} {result.reason}"
    assert result.fault is None
    assert result.exit_ip, "the exit address"


async def hides_password(d: ProxyProvider) -> None:
    proxy = (await d.lease("session-1", True)).proxy
    secret = proxy.secret()
    if secret is None:
        return
    for text in (
        repr(proxy),
        str(proxy),
        proxy.redacted_url(),
        json.dumps(asdict(proxy), default=str),
    ):
        assert secret not in text, f"password shown in {text}"
    assert ":***@" in proxy.redacted_url()


async def rotate_changes_exit(d: ProxyProvider) -> None:
    rotate = getattr(d, "rotate", None)
    if not d.supports("rotate") or rotate is None:
        return
    a = await d.lease("session-1", True)
    b: Lease = await rotate(a)
    assert b.proxy.id == a.proxy.id
    assert b.identity == "session-1"
    assert b.proxy.exit_ip != a.proxy.exit_ip
    assert (await d.lease("session-1", True)).proxy.exit_ip == b.proxy.exit_ip


PROXY_CONTRACT = define_contract(
    "proxy",
    PROXY_SPEC_VERSION,
    [
        ContractCase[ProxyProvider]("names only known capabilities", known_capabilities),
        ContractCase(
            "inventory lists dialable proxies, or none without the capability", inventory_lists
        ),
        ContractCase("a lease names the identity, the provider and a dialable proxy", lease_names),
        ContractCase(
            "a sticky lease gives the same proxy to one identity until release", sticky_same
        ),
        ContractCase("two identities get different sticky proxies", two_identities),
        ContractCase("release ends a lease and a second release is no error", release_twice),
        ContractCase("a lease skips excluded proxies", skips_excluded),
        ContractCase(
            "a lease in a country gives a proxy of that country, with the capability", country_lease
        ),
        ContractCase("a lease refuses an empty identity and a bad country", refuses_bad_input),
        ContractCase("a probe of a leased proxy is ok and names the exit", probe_ok),
        ContractCase(
            "a proxy hides its password in JSON, in inspect and in its redacted URL", hides_password
        ),
        ContractCase(
            "rotate keeps the endpoint and changes the exit, with the capability",
            rotate_changes_exit,
        ),
    ],
    cases_file=CASES / "proxy.cases.json",
)
