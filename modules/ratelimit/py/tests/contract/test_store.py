"""The rate store contract on memory, fake and redis (fakeredis with Lua)."""

import fakeredis
from launchwright.kernel.testing import contract_tests
from launchwright.ratelimit import FakeRateStoreDriver, MemoryRateStoreDriver, RedisRateStoreDriver
from launchwright.ratelimit.testing import RATE_STORE_CONTRACT


def redis_on_fakeredis() -> RedisRateStoreDriver:
    # A new fake server per store, so the cases share no keys.
    client = fakeredis.FakeAsyncRedis(server=fakeredis.FakeServer())
    return RedisRateStoreDriver({"url": "redis://fake", "prefix": "app:"}, client)


test_memory_contract = contract_tests(RATE_STORE_CONTRACT, MemoryRateStoreDriver)
test_fake_contract = contract_tests(RATE_STORE_CONTRACT, FakeRateStoreDriver)
test_redis_contract = contract_tests(RATE_STORE_CONTRACT, redis_on_fakeredis)
