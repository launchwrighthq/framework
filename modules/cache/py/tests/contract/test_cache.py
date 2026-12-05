import logging
from typing import cast

import fakeredis
from launchwright.cache import (
    CacheDriver,
    FakeCacheDriver,
    GuardedCacheDriver,
    MemoryCacheDriver,
    NoneCacheDriver,
    RedisCacheDriver,
)
from launchwright.cache.testing import CACHE_CONTRACT
from launchwright.kernel.testing import contract_tests


def guarded_fake() -> CacheDriver:
    return cast(CacheDriver, GuardedCacheDriver(FakeCacheDriver(), logging.getLogger("test")))


def redis_on_fakeredis() -> RedisCacheDriver:
    # A new fake server per driver, so the cases share no keys.
    client = fakeredis.FakeAsyncRedis(server=fakeredis.FakeServer())
    return RedisCacheDriver({"url": "redis://fake", "prefix": "app:"}, client)


test_memory_contract = contract_tests(CACHE_CONTRACT, MemoryCacheDriver)
test_none_contract = contract_tests(CACHE_CONTRACT, NoneCacheDriver)
test_fake_contract = contract_tests(CACHE_CONTRACT, FakeCacheDriver)
test_guarded_contract = contract_tests(CACHE_CONTRACT, guarded_fake)
test_redis_contract = contract_tests(CACHE_CONTRACT, redis_on_fakeredis)
