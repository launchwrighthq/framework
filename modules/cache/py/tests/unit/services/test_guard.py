import logging
import socket
import time
from typing import Any

import pytest
from launchwright.cache import (
    CACHE_SPEC_VERSION,
    CacheManager,
    FakeCacheDriver,
    GuardedCacheDriver,
    RedisCacheDriver,
)
from launchwright.kernel import BaseDriver, LaunchwrightError

LOGGER = "launchwright.test.cache"


class ThrowingDriver(BaseDriver):
    """Every call raises a plain error, as a client does when the server is gone."""

    def __init__(self) -> None:
        super().__init__("throwing", CACHE_SPEC_VERSION, ["store", "shared"])

    def _fail(self) -> Any:
        raise ConnectionRefusedError("connect ECONNREFUSED 127.0.0.1:6379")

    async def get(self, key: str, default: Any = None) -> Any:
        return self._fail()

    async def set(self, key: str, value: Any, ttl_ms: int | None = None) -> None:
        self._fail()

    async def delete(self, key: str) -> None:
        self._fail()

    async def delete_prefix(self, prefix: str) -> None:
        self._fail()

    async def incr(self, key: str, by: int = 1, ttl_ms: int | None = None) -> int | None:
        return self._fail()  # type: ignore[no-any-return]

    async def close(self) -> None:
        return None


def warnings(caplog: pytest.LogCaptureFixture) -> list[logging.LogRecord]:
    return [r for r in caplog.records if r.name == LOGGER and r.levelno == logging.WARNING]


async def test_throwing_driver_gives_misses_and_one_warning(
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.WARNING, logger=LOGGER)
    g = GuardedCacheDriver(ThrowingDriver(), logging.getLogger(LOGGER))
    assert await g.get("k") is None
    assert await g.get("k", "dflt") == "dflt"
    await g.set("k", 1)
    await g.delete("k")
    await g.delete_prefix("k")
    assert await g.incr("k") is None
    [record] = warnings(caplog)
    assert record.getMessage() == "cache unavailable, serving a miss"
    assert record.__dict__["driver"] == "throwing"
    assert record.__dict__["op"] == "get"
    assert record.__dict__["skipped"] == 0


async def test_one_warning_per_minute_with_skipped_count(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.WARNING, logger=LOGGER)
    now = 1_000_000.0
    fake = FakeCacheDriver()
    fake.down = True
    g = GuardedCacheDriver(fake, logging.getLogger(LOGGER), now=lambda: now)
    for i in range(50):
        await g.get(f"k{i}")
    now += 59_999
    assert await g.incr("n") is None
    assert len(warnings(caplog)) == 1
    now += 1
    await g.set("k", 1)
    records = warnings(caplog)
    assert len(records) == 2
    assert records[1].__dict__["op"] == "set"
    assert records[1].__dict__["code"] == "cache.unavailable"
    assert records[1].__dict__["skipped"] == 50


async def test_no_key_or_value_in_the_log(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.WARNING, logger=LOGGER)
    g = GuardedCacheDriver(ThrowingDriver(), logging.getLogger(LOGGER))
    await g.set("user:42:email", "person@example.com")
    text = repr([r.__dict__ for r in warnings(caplog)])
    assert "user:42" not in text
    assert "person@example.com" not in text


async def test_cache_invalid_still_raises() -> None:
    g = GuardedCacheDriver(FakeCacheDriver(), logging.getLogger(LOGGER))
    with pytest.raises(LaunchwrightError) as info:
        await g.set("k", {1, 2})
    assert info.value.code == "cache.invalid"


async def test_manager_guards_an_extended_driver(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.WARNING, logger=LOGGER)
    m = CacheManager({"default": "down"}, logging.getLogger(LOGGER))
    m.extend("down", lambda cfg: ThrowingDriver())
    assert await m.get("k") is None
    assert await m.incr("k") is None

    async def compute() -> str:
        return "computed"

    assert await m.wrap("k", 1_000, compute) == "computed"
    assert len(warnings(caplog)) == 1


def closed_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port: int = s.getsockname()[1]
    return port


async def test_redis_refused_connection(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.WARNING, logger=LOGGER)
    url = f"redis://127.0.0.1:{closed_port()}"
    raw = RedisCacheDriver({"url": url, "commandTimeoutMs": 300, "connectTimeoutMs": 300})
    with pytest.raises(LaunchwrightError) as info:
        await raw.get("k")
    assert info.value.code == "cache.unavailable"
    await raw.close()

    m = CacheManager(
        {"default": "redis", "drivers": {"redis": {"url": url, "command_timeout_ms": 300}}},
        logging.getLogger(LOGGER),
    )
    started = time.monotonic()
    assert await m.get("k") is None
    await m.set("k", 1, 1_000)
    await m.delete("k")
    await m.delete_prefix("k")
    assert await m.incr("k") is None
    await m.close()
    assert time.monotonic() - started < 5
    [record] = warnings(caplog)
    assert record.__dict__["driver"] == "redis"
    assert record.__dict__["code"] == "cache.unavailable"
