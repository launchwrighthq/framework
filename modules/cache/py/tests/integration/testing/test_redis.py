from launchwright.kernel.testing import worker_number
from redis.asyncio import Redis


# Both tests set the same key only when it is missing. Without the flush, the second one fails.
async def test_flushes_the_worker_redis_index_before_a_test(redis: Redis) -> None:
    assert await redis.set("lw:test:key", "one", nx=True) is True


async def test_starts_the_next_test_without_the_keys_of_the_last_one(redis: Redis) -> None:
    assert await redis.set("lw:test:key", "two", nx=True) is True


async def test_uses_index_worker_minus_1(redis: Redis) -> None:
    info = await redis.client_info()
    assert int(info["db"]) == worker_number() - 1
