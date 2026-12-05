"""The dishka provider: boot checks, the pool binding and the shared breaker on the cache."""

from typing import Any

import pytest
from launchwright.cache import CacheManager, CacheProvider, MemoryCacheDriver
from launchwright.db import DbProvider
from launchwright.kernel import BootError, make_container
from launchwright.proxy import (
    CacheBreakerStore,
    DeferredBreakerStore,
    MemoryBreakerStore,
    ProxyModuleProvider,
    ProxyPool,
)
from launchwright.secrets import SealedBox, SecretsProvider

PROXY = {
    "profiles": {
        "webshare_dc": {"driver": "webshare", "apiKey": "k", "planId": "10000"},
        "webshare_re": {"driver": "webshare", "apiKey": "k", "planId": "10001"},
    },
    "tasks": {"t": "webshare_dc|webshare_re"},
}
# The engine connects on its first query, and these tests make none.
DB = {"url": "postgresql://proxy@127.0.0.1:9/proxy", "tables": {"proxy": {"exits": "proxies"}}}


def settings(proxy: dict[str, Any], *, sealed: bool = True) -> dict[str, Any]:
    keys = {"key": SealedBox.generate_key(), "indexKey": SealedBox.generate_key()}
    return {"db": DB, "secrets": {"sealed": keys} if sealed else {}, "proxy": proxy}


def providers() -> list[Any]:
    return [DbProvider(), SecretsProvider(), ProxyModuleProvider()]


async def test_binds_the_pool_with_two_profiles_on_one_driver() -> None:
    container = make_container(providers(), settings(PROXY), announce=False)
    pool = await container.get(ProxyPool)
    assert [(p, pool.profiles.driver_of(p)) for p in pool.profiles.names()] == [
        ("webshare_dc", "webshare"),
        ("webshare_re", "webshare"),
    ]
    assert pool.inventory_profiles() == ["webshare_dc", "webshare_re"]
    assert pool.tables.exits.name == "proxies"
    await container.close()


def test_fails_boot_without_the_sealed_box_keys() -> None:
    with pytest.raises(BootError) as caught:
        make_container(providers(), settings(PROXY, sealed=False), announce=False)
    assert caught.value.key == "secrets.sealed.key"


def test_fails_boot_with_secrets_sealed_key_when_the_process_holds_no_sealing_key(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("LW_TEST_PROXY_NO_KEY", raising=False)
    sealed = {"keys": {"k2026": "LW_TEST_PROXY_NO_KEY"}, "current": "k2026"}
    with pytest.raises(BootError) as caught:
        make_container(
            providers(), {"db": DB, "secrets": {"sealed": sealed}, "proxy": PROXY}, announce=False
        )
    assert (caught.value.code, caught.value.key) == (
        "secrets.sealed.key",
        "secrets.sealed.keys.k2026",
    )


def test_fails_boot_on_a_bad_profile_field() -> None:
    bad = {"profiles": {"ipr": {"driver": "iproyal", "username": "u"}}}
    with pytest.raises(BootError) as caught:
        make_container(providers(), settings(bad), announce=False)
    assert caught.value.key == "proxy.profiles.ipr.password"


@pytest.mark.parametrize("old", ["default", "order", "drivers", "bindings"])
def test_fails_boot_on_a_key_of_the_binding_model(old: str) -> None:
    with pytest.raises(BootError) as caught:
        make_container(providers(), settings({old: "fake"}), announce=False)
    assert caught.value.key == f"proxy.{old}"


async def test_two_containers_on_one_cache_share_the_breaker_of_a_profile() -> None:
    shared = MemoryCacheDriver()
    pools: list[ProxyPool] = []
    for _ in range(2):
        container = make_container(
            [CacheProvider(), *providers()],
            {**settings(PROXY), "cache": {"default": "memory"}},
            announce=False,
        )
        cache = await container.get(CacheManager)
        cache.extend("memory", lambda _cfg: shared)
        pool = await container.get(ProxyPool)
        assert isinstance(pool.breaker.store, DeferredBreakerStore)
        assert isinstance(await pool.breaker.store.store(), CacheBreakerStore)
        pools.append(pool)
    await pools[0].breaker.report("webshare_re", "PROVIDER")
    assert await shared.get("proxy:breaker:webshare_re") is not None
    states = [await pools[1].breaker.state(p) for p in ("webshare_dc", "webshare_re")]
    assert states == ["closed", "open"]


async def test_keeps_the_breaker_in_the_process_without_the_cache_provider() -> None:
    container = make_container(providers(), settings(PROXY), announce=False)
    pool = await container.get(ProxyPool)
    assert isinstance(pool.breaker.store, DeferredBreakerStore)
    assert isinstance(await pool.breaker.store.store(), MemoryBreakerStore)
    await container.close()
