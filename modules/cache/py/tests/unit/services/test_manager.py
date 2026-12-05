import asyncio
import logging

import pytest
from launchwright.cache import CacheManager, CacheProvider, FakeCacheDriver, MemoryCacheDriver
from launchwright.kernel import BootError, LaunchwrightError, make_container

QUIET = logging.getLogger("launchwright.test.quiet")


def manager() -> tuple[CacheManager, FakeCacheDriver]:
    fake = FakeCacheDriver()
    m = CacheManager({"default": "fake"}, QUIET)
    m.extend("fake", lambda cfg: fake)
    return m, fake


async def test_wrap_runs_fn_once_for_concurrent_calls() -> None:
    m, fake = manager()
    runs = 0
    gate = asyncio.Event()

    async def fn() -> dict[str, int]:
        nonlocal runs
        runs += 1
        await gate.wait()
        return {"n": 7}

    calls = [asyncio.ensure_future(m.wrap("k", 1_000, fn)) for _ in range(20)]
    await asyncio.sleep(0)
    gate.set()
    results = await asyncio.gather(*calls)
    assert runs == 1
    assert all(r == {"n": 7} for r in results)
    assert len([c for c in fake.calls if c.op == "get"]) == 1
    assert len([c for c in fake.calls if c.op == "set"]) == 1


async def test_wrap_hit_skips_fn() -> None:
    m, _ = manager()

    async def first() -> str:
        return "first"

    async def second() -> str:
        raise AssertionError("fn must not run on a hit")

    await m.wrap("k", 1_000, first)
    assert await m.wrap("k", 1_000, second) == "first"


async def test_wrap_caches_none() -> None:
    m, _ = manager()

    async def none() -> None:
        return None

    async def other() -> str:
        return "other"

    await m.wrap("k", 1_000, none)
    assert await m.wrap("k", 1_000, other) is None


async def test_wrap_error_reaches_every_caller_and_is_not_cached() -> None:
    m, _ = manager()
    runs = 0

    async def failing() -> str:
        nonlocal runs
        runs += 1
        await asyncio.sleep(0)
        raise RuntimeError("upstream down")

    results = await asyncio.gather(
        m.wrap("k", 1_000, failing), m.wrap("k", 1_000, failing), return_exceptions=True
    )
    assert all(isinstance(r, RuntimeError) for r in results)
    assert runs == 1

    async def ok() -> str:
        return "ok"

    assert await m.wrap("k", 1_000, ok) == "ok"


async def test_wrap_on_outage_returns_fn_value() -> None:
    m, fake = manager()
    fake.down = True

    async def fn() -> int:
        return 5

    assert await m.wrap("k", 1_000, fn) == 5


def test_encoding_matches_ts_json_stringify() -> None:
    from launchwright.cache.services.codec import encode

    assert encode({"a": [1, "x", None, True], "é": 1.5}) == '{"a":[1,"x",null,true],"é":1.5}'


async def test_memory_lru_cap() -> None:
    d = MemoryCacheDriver({"maxEntries": 2})
    await d.set("a", 1)
    await d.set("b", 2)
    await d.get("a")
    await d.set("c", 3)
    assert await d.get("a") == 1
    assert await d.get("b") is None
    assert len(d) == 2


async def test_memory_incr_on_text_raises_cache_command() -> None:
    d = MemoryCacheDriver()
    await d.set("k", "text")
    with pytest.raises(LaunchwrightError) as info:
        await d.incr("k")
    assert info.value.code == "cache.command"


async def test_provider_binds_memory_manager() -> None:
    container = make_container([CacheProvider()], {})
    cache = await container.get(CacheManager)
    assert cache.driver().name == "memory"
    await cache.set("k", {"v": 1})
    assert await cache.get("k") == {"v": 1}
    await container.close()


def test_provider_missing_redis_url_fails_boot() -> None:
    with pytest.raises(BootError) as info:
        make_container(
            [CacheProvider()],
            {"cache": {"default": "redis", "drivers": {"redis": {}}}},
            env_file=".env.production",
        )
    assert info.value.key == "cache.drivers.redis.url"
    assert "cache.drivers.redis.url" in str(info.value)
    assert ".env.production" in str(info.value)


def test_provider_unknown_driver_fails_boot() -> None:
    with pytest.raises(BootError) as info:
        make_container([CacheProvider()], {"cache": {"default": "memcached"}})
    assert info.value.key == "cache.default"
