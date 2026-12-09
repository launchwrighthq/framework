"""The BullMQ wake queue of one lane, read and changed with a Redis client of the test.

``take_and_die`` acts as a taker that died: the message stays active and its lock is gone.
``allow_check`` removes the key with which BullMQ limits the stalled check to one per interval.
"""

from __future__ import annotations

import json
from typing import Any

from bullmq import Queue
from redis.asyncio import Redis


class WakeQueue:
    def __init__(self, redis: Redis, prefix: str, lane: str = "default") -> None:
        self.redis = redis
        self.prefix = prefix
        self.key = f"{prefix}:wake-{lane}"
        self.queue = Queue(f"wake-{lane}", {"connection": redis, "prefix": prefix})

    async def waiting(self) -> list[str]:
        """The ids of the messages that wait, oldest first."""
        found: list[str] = await self.redis.lrange(f"{self.key}:wait", 0, -1)
        return list(reversed(found))

    async def active(self) -> list[str]:
        found: list[str] = await self.redis.lrange(f"{self.key}:active", 0, -1)
        return found

    async def message(self, message_id: str) -> dict[str, Any]:
        """The hash of one message, with ``data`` and ``opts`` parsed. Empty when it is gone."""
        raw: dict[str, str] = await self.redis.hgetall(f"{self.key}:{message_id}")
        parsed = {name: json.loads(raw[name]) for name in ("data", "opts") if name in raw}
        return {**raw, **parsed}

    async def queues(self) -> set[str]:
        """The BullMQ queue names that hold a key under the prefix."""
        keys: list[str] = await self.redis.keys(f"{self.prefix}:*")
        return {key.split(":")[1] for key in keys}

    async def add(self, name: str, data: Any, message_id: str) -> None:
        """Add a message with any data, as a producer with a defect does."""
        await self.queue.add(name, data, {"jobId": message_id})

    async def take_and_die(self) -> str:
        found, message_id, _, _ = await self.queue.backend.moveToActive(
            "dead-taker", {"lockDuration": 30_000}
        )
        assert found is not None
        await self.redis.delete(f"{self.key}:{message_id}:lock")
        return str(message_id)

    async def allow_check(self) -> None:
        await self.redis.delete(f"{self.key}:stalled-check")

    async def stalled_check(self, max_stalls: int = 1) -> None:
        """One stalled check, as another process of the project runs it."""
        await self.allow_check()
        await self.queue.backend.moveStalledJobsToWait(max_stalls, 5_000)

    async def checked(self) -> bool:
        """True after a stalled check, for one check interval."""
        return bool(await self.redis.exists(f"{self.key}:stalled-check"))

    async def drop(self) -> None:
        """Delete every key of the prefix: the wake messages are lost."""
        keys: list[str] = await self.redis.keys(f"{self.prefix}:*")
        if keys:
            await self.redis.delete(*keys)
