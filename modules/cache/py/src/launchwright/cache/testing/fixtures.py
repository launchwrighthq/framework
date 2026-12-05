"""The ``redis`` pytest fixture of launchwright-cache, loaded by the ``pytest11`` entry point."""

from __future__ import annotations

from collections.abc import AsyncIterator

import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.kernel.testing import redis_test_url
from redis.asyncio import Redis
from redis.exceptions import ConnectionError as RedisConnectionError


@pytest.fixture
async def redis() -> AsyncIterator[Redis]:
    """A client on the Redis database index of this worker, flushed before the test."""
    client = Redis.from_url(redis_test_url())
    try:
        try:
            await client.flushdb()
        except RedisConnectionError as error:
            raise LaunchwrightError(
                "testing.services",
                "Cannot connect to the test Redis. "
                "Run lw test services up, then lw test services status.",
            ) from error
        yield client
    finally:
        await client.aclose()
