from typing import Any

from launchwright.cache import RedisCacheDriver
from redis.asyncio import Redis


async def _connection_lost(*_args: Any, **_kwargs: Any) -> bool:
    raise ConnectionError("connection lost after the MULTI")


async def test_sets_the_window_expiry_in_the_same_multi_as_the_increment(redis: Redis) -> None:
    # The client's own PEXPIRE fails, as when the process stops after the MULTI.
    redis.pexpire = _connection_lost  # type: ignore[method-assign]
    driver = RedisCacheDriver({"url": "redis://unused", "prefix": "lwtest:incr:"}, redis)
    assert await driver.incr("hits", 1, 60_000) == 1
    ttl = await redis.pttl("lwtest:incr:hits")
    assert 0 < ttl <= 60_000


async def test_keeps_the_first_window_expiry_on_a_later_increment(redis: Redis) -> None:
    driver = RedisCacheDriver({"url": "redis://unused", "prefix": "lwtest:incr:"}, redis)
    await driver.incr("window", 1, 60_000)
    first = await redis.pexpiretime("lwtest:incr:window")
    assert await driver.incr("window", 1, 120_000) == 2
    assert await redis.pexpiretime("lwtest:incr:window") == first
