"""The ``redis`` cache driver on redis-py asyncio. It reads and writes the same keys as TS."""

import re
from collections.abc import Awaitable, Callable, Mapping
from typing import Any

from launchwright.cache.drivers.cache.contract import CACHE_SPEC_VERSION, SHARED, STORE
from launchwright.cache.services.codec import check_by, check_ttl, decode, encode
from launchwright.kernel import BaseDriver, LaunchwrightError, SectionModel
from pydantic import ConfigDict, Field
from pydantic.alias_generators import to_camel
from redis.asyncio import Redis
from redis.backoff import NoBackoff
from redis.exceptions import RedisError, ResponseError
from redis.retry import Retry

SCAN_COUNT = 500
GLOB = re.compile(r"[\\*?\[\]]")


class RedisConfig(SectionModel):
    """Config of the ``redis`` driver: ``cache.drivers.redis``. Keys take snake or camel case."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")

    url: str = Field(min_length=1)
    """The connection URL, for example ``redis://127.0.0.1:6379/0``. Required."""
    prefix: str = ""
    """A prefix for every key, so that apps can share one Redis."""
    command_timeout_ms: int = Field(default=500, gt=0)
    connect_timeout_ms: int = Field(default=2_000, gt=0)


def prefix_pattern(prefix: str) -> str:
    """Return a SCAN MATCH pattern: the text before the first glob character, then ``*``.

    It matches a superset, so the caller keeps only the keys that start with ``prefix``.
    """
    return GLOB.split(prefix, maxsplit=1)[0] + "*"


def _text(raw: Any) -> str:
    return raw.decode() if isinstance(raw, bytes) else str(raw)


class RedisCacheDriver(BaseDriver):
    """A cache in Redis. Values are compact JSON strings.

    A command fails after ``command_timeout_ms``, with no retry, so an outage gives a fast miss.
    """

    def __init__(self, config: Mapping[str, Any], client: "Redis | None" = None) -> None:
        super().__init__("redis", CACHE_SPEC_VERSION, [STORE, SHARED])
        cfg = RedisConfig.model_validate(dict(config))
        self.prefix = cfg.prefix
        self.client: Redis = client or Redis.from_url(
            cfg.url,
            socket_timeout=cfg.command_timeout_ms / 1000,
            socket_connect_timeout=cfg.connect_timeout_ms / 1000,
            retry=Retry(NoBackoff(), 0),
        )

    async def get(self, key: str, default: Any = None) -> Any:
        raw = await self._run("get", lambda: self.client.get(self.prefix + key))
        return default if raw is None else decode(_text(raw))

    async def set(self, key: str, value: Any, ttl_ms: int | None = None) -> None:
        check_ttl(ttl_ms)
        text = encode(value)
        await self._run("set", lambda: self.client.set(self.prefix + key, text, px=ttl_ms))

    async def delete(self, key: str) -> None:
        await self._run("delete", lambda: self.client.delete(self.prefix + key))

    async def delete_prefix(self, prefix: str) -> None:
        full = self.prefix + prefix

        async def scan_and_delete() -> None:
            batch: list[str] = []
            async for raw in self.client.scan_iter(match=prefix_pattern(full), count=SCAN_COUNT):
                key = _text(raw)
                if key.startswith(full):
                    batch.append(key)
                if len(batch) >= SCAN_COUNT:
                    await self.client.delete(*batch)
                    batch = []
            if batch:
                await self.client.delete(*batch)

        await self._run("delete_prefix", scan_and_delete)

    async def incr(self, key: str, by: int = 1, ttl_ms: int | None = None) -> int | None:
        check_by(by)
        check_ttl(ttl_ms)
        full = self.prefix + key

        async def run() -> int:
            # PEXPIRE NX runs in the same MULTI, so a counter never exists without its window.
            # NX sets the expiry only when the key has none, so a later call does not move it.
            async with self.client.pipeline(transaction=True) as pipe:
                pipe.incrby(full, by)
                if ttl_ms is not None:
                    pipe.pexpire(full, ttl_ms, nx=True)
                replies = await pipe.execute()
            return int(replies[0])

        return await self._run("incr", run)

    async def close(self) -> None:
        await self.client.aclose()

    async def _run[T](self, op: str, fn: Callable[[], Awaitable[T]]) -> T:
        """Run one command. A reply error is ``cache.command``, another is ``cache.unavailable``."""
        try:
            return await fn()
        except ResponseError as error:
            raise LaunchwrightError(
                "cache.command",
                f"redis {op} failed: {error}",
                context={"driver": "redis", "op": op},
            ) from error
        except (RedisError, OSError) as error:
            raise LaunchwrightError(
                "cache.unavailable",
                f"redis {op} failed: {error}",
                context={"driver": "redis", "op": op},
            ) from error
