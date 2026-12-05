"""The ``redis`` rate store on redis-py asyncio. It runs the same script text as TS."""

from collections.abc import Awaitable, Callable, Mapping
from typing import Any, cast

from launchwright.kernel import BaseDriver, LaunchwrightError, SectionModel
from launchwright.ratelimit.drivers.store.contract import (
    FIXED_WINDOW,
    RATE_STORE_SPEC_VERSION,
    SHARED,
    SLIDING_WINDOW,
    TOKEN_BUCKET,
)
from launchwright.ratelimit.services.algorithm import (
    ALGORITHM_TAG,
    BucketState,
    Step,
    StepResult,
    keep_ms,
    window_start,
)
from launchwright.ratelimit.services.facts import facts_text
from pydantic import ConfigDict, Field
from pydantic.alias_generators import to_camel
from redis.asyncio import Redis
from redis.backoff import NoBackoff
from redis.exceptions import RedisError
from redis.retry import Retry

TAKE_SCRIPT = """
local tag = ARGV[1]
local limit = tonumber(ARGV[2])
local w = tonumber(ARGV[3])
local cap = tonumber(ARGV[4])
local cost = tonumber(ARGV[5])
local now = tonumber(ARGV[6])
local keep = tonumber(ARGV[7])
local ws = tonumber(ARGV[8])
local fade = tonumber(ARGV[9])
local h = redis.call('HMGET', KEYS[1], 'c', 'p', 's')
local c = tonumber(h[1])
local p = tonumber(h[2]) or 0
local s = tonumber(h[3])
local ok = 0
if tag == 'tb' then
  local rate = limit / w
  if c == nil or s == nil then c = cap else c = math.min(cap, c + math.max(0, now - s) * rate) end
  if c >= cost then
    c = c - cost
    ok = 1
  end
  p = 0
  s = now
else
  if c == nil or s == nil then
    c = 0
    p = 0
  elseif s == ws then
    -- the current window: keep c and p
  elseif s == ws - w then
    p = c
    c = 0
  else
    c = 0
    p = 0
  end
  if tag == 'fw' then p = 0 end
  local used = c
  if tag == 'sw' then used = p * fade / w + c end
  if used + cost <= limit then
    c = c + cost
    ok = 1
  end
  s = ws
end
redis.call('HSET', KEYS[1], 'c', tostring(c), 'p', tostring(p), 's', tostring(s))
redis.call('PEXPIRE', KEYS[1], keep)
return { ok, tostring(c), tostring(p), tostring(s) }
"""
"""One atomic step of a bucket in a Redis hash. The text of ``TAKE_SCRIPT`` in ``redis.mts``."""


class RedisStoreConfig(SectionModel):
    """Config of the ``redis`` store: ``ratelimit.drivers.redis``. Keys take snake or camel case."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")

    url: str = Field(min_length=1)
    """The connection URL, for example ``redis://127.0.0.1:6379/0``. Required."""
    prefix: str = ""
    command_timeout_ms: int = Field(default=500, gt=0)
    connect_timeout_ms: int = Field(default=2_000, gt=0)


def _text(raw: Any) -> str:
    return raw.decode() if isinstance(raw, bytes) else str(raw)


class RedisRateStoreDriver(BaseDriver):
    """Buckets in Redis hashes (``c``, ``p``, ``s``). TS and Python share the keys."""

    def __init__(self, config: Mapping[str, Any], client: "Redis | None" = None) -> None:
        super().__init__(
            "redis", RATE_STORE_SPEC_VERSION, [FIXED_WINDOW, SLIDING_WINDOW, TOKEN_BUCKET, SHARED]
        )
        cfg = RedisStoreConfig.model_validate(dict(config))
        self.prefix = cfg.prefix
        self.client: Redis = client or Redis.from_url(
            cfg.url,
            socket_timeout=cfg.command_timeout_ms / 1000,
            socket_connect_timeout=cfg.connect_timeout_ms / 1000,
            retry=Retry(NoBackoff(), 0),
        )

    async def take(self, key: str, s: Step, now: int) -> StepResult:
        ws = window_start(now, s.window_ms)
        args: list[str | int] = [
            ALGORITHM_TAG[s.algorithm],
            s.limit,
            s.window_ms,
            s.capacity,
            s.cost,
            now,
            max(1, keep_ms(s, now)),
            ws,
            s.window_ms - (now - ws),
        ]

        def run() -> Awaitable[Any]:
            return self.client.eval(TAKE_SCRIPT, 1, self.prefix + key, *args)

        reply = await self._run("take", run)
        ok, count, prev, start = (_text(x) for x in reply)
        return StepResult(ok == "1", BucketState(float(count), float(prev), int(float(start))))

    async def peek(self, key: str, s: Step, now: int) -> BucketState | None:
        def run() -> Awaitable[Any]:
            return cast(Awaitable[Any], self.client.hgetall(self.prefix + key))

        raw = await self._run("peek", run)
        fields = {_text(k): _text(v) for k, v in dict(raw).items()}
        if "c" not in fields or "s" not in fields:
            return None
        return BucketState(float(fields["c"]), float(fields.get("p", "0")), int(float(fields["s"])))

    async def reset(self, key: str) -> None:
        await self._run("reset", lambda: self.client.delete(self.prefix + key))

    async def close(self) -> None:
        await self.client.aclose()

    async def _run(self, op: str, fn: Callable[[], Awaitable[Any]]) -> Any:
        try:
            return await fn()
        except RedisError as error:
            raise LaunchwrightError(
                "ratelimit.store.redis",
                f"Redis rate store {op} failed ({facts_text(error)}).",
                context={"op": op},
            ) from error
