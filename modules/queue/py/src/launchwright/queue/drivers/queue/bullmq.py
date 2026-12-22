"""The ``bullmq`` queue driver. TS twin: ``drivers/queue/bullmq.mts``.

Jobs live in Postgres rows, as with the ``postgres`` driver. BullMQ on Redis carries a wake
message ``{id, generation}`` per job that becomes claimable, on the BullMQ queue ``wake-<lane>``
under the key prefix ``prefix``. A worker takes a message, claims the row and commits, then
removes the message. The row stays the truth, and the claim poll finds a job whose wake was
lost. The packages ``bullmq`` and ``redis`` load on the first wake call.
"""

from __future__ import annotations

import asyncio
import importlib
import logging
import threading
import uuid
from collections.abc import Awaitable, Callable, Mapping
from dataclasses import dataclass
from fnmatch import fnmatchcase
from typing import Any

import psycopg
from launchwright.kernel import Clock, LaunchwrightError, SectionModel, SystemClock
from pydantic import ConfigDict, Field
from pydantic.alias_generators import to_camel

from ...services.effect_page import MAX_PAGE_LIMIT
from ...services.lanes import DEFAULT_LANE, LaneRoutes, Lanes
from .contract import (
    MAX_RESULT_BYTES,
    ClaimAffinity,
    ClaimedJob,
    SentWakes,
    Wake,
    wake_body,
    wake_message,
)
from .postgres import ClaimFilter, Connect, PostgresConfig, PostgresQueueDriver, poll_only_patterns

log = logging.getLogger("launchwright.queue.bullmq")

_TABLE = r"^[a-z_][a-z0-9_]{0,62}$"


class BullMqConfig(SectionModel):
    """Config of the ``bullmq`` driver.

    ``url`` is the Redis URL and ``prefix`` the BullMQ key prefix, as in TS. ``dbUrl`` is the
    Postgres URL of the job rows; the provider takes ``db.url`` when it is absent. ``table``,
    ``inboundTable``, ``effectsTable`` and ``pausesTable`` are the physical table names.
    ``lanes`` and ``defaultLane`` come from settings ``queue.lanes`` and ``queue.defaultLane``.
    ``stalledIntervalMs`` is the shortest time between two stalled checks of one wake queue.
    ``pollOnly`` holds kind patterns, without a payload rule, whose jobs get no wake message.
    ``pollSliceMs`` is the sleep between two reads of the wake queues. ``wakeLockMs`` is the
    BullMQ lock of a taken wake message: a message whose taker died stalls after it.
    ``maxStalls`` is the stalls of one wake message after which BullMQ marks it failed.
    ``connectTimeoutMs`` is the connect and the read timeout of a Redis call.
    """

    model_config = ConfigDict(extra="forbid", alias_generator=to_camel, populate_by_name=True)

    url: str = Field(min_length=1)
    db_url: str = Field(min_length=1)
    table: str = Field(default="queue_jobs", pattern=_TABLE)
    inbound_table: str = Field(default="queue_inbound", pattern=_TABLE)
    effects_table: str = Field(default="queue_effects", pattern=_TABLE)
    pauses_table: str = Field(default="queue_pauses", pattern=_TABLE)
    prefix: str = Field(default="lw", min_length=1)
    stalled_interval_ms: int = Field(default=5_000, gt=0)
    lanes: dict[str, list[str]] = Field(default_factory=dict)
    default_lane: str = DEFAULT_LANE
    poll_only: list[str] = Field(default_factory=list)
    poll_slice_ms: int = Field(default=100, gt=0)
    wake_lock_ms: int = Field(default=30_000, gt=0)
    max_stalls: int = Field(default=1, gt=0)
    connect_timeout_ms: int = Field(default=5_000, gt=0)

    def rows(self) -> PostgresConfig:
        """The config of the job rows."""
        tables = {"inbound_table": self.inbound_table, "effects_table": self.effects_table}
        return PostgresConfig(
            url=self.db_url, table=self.table, pauses_table=self.pauses_table, **tables
        )


def outage_errors() -> tuple[type[Exception], ...]:
    """The errors of a Redis server that does not answer: those of ``redis`` and a socket
    error."""
    return (importlib.import_module("redis.exceptions").RedisError, OSError)


def redis_errors() -> tuple[type[Exception], ...]:
    """The errors of a Redis read: an outage, a URL that ``redis`` refuses, and the
    ``TypeError`` that Python ``bullmq`` raises when a script refuses."""
    return (*outage_errors(), ValueError, TypeError)


def wake_queue(lane: str) -> str:
    """The BullMQ queue of ``lane``: ``wake-<lane>``."""
    return f"wake-{lane}"


class WakeRedis:
    """One Redis client with the BullMQ wake queues on it. A ``redis.asyncio`` client belongs
    to the event loop of its first call, so the driver keeps one per loop."""

    def __init__(self, config: BullMqConfig) -> None:
        redis = importlib.import_module("redis.asyncio")
        retry = importlib.import_module("redis.asyncio.retry").Retry
        no_backoff = importlib.import_module("redis.backoff").NoBackoff
        self._bullmq = importlib.import_module("bullmq")
        self._prefix = config.prefix
        self._lock_ms = config.wake_lock_ms
        self._max_stalls = config.max_stalls
        self._queues: dict[str, Any] = {}
        timeout_s = config.connect_timeout_ms / 1000
        # One retry with no wait: a dead idle connection opens again, and a dead server fails
        # within the timeouts.
        self.client = redis.from_url(
            config.url,
            decode_responses=True,
            socket_connect_timeout=timeout_s,
            socket_timeout=timeout_s,
            retry=retry(no_backoff(), 1),
        )

    def queue(self, lane: str) -> Any:
        """The BullMQ ``Queue`` of ``lane`` on this client."""
        found = self._queues.get(lane)
        if found is None:
            options = {"connection": self.client, "prefix": self._prefix}
            found = self._queues[lane] = self._bullmq.Queue(wake_queue(lane), options)
        return found

    async def add(self, lane: str, wake: Wake) -> None:
        """Add the wake message of ``wake``. A second add of one job and generation adds
        nothing."""
        queue = self.queue(lane)
        options = {
            "jobId": f"{wake.id}.{wake.generation}",
            "attempts": 1,
            "removeOnComplete": True,
            "removeOnFail": True,
        }
        message = self._bullmq.Job(queue, wake.kind, wake_body(wake), options)
        # Python ``Job`` adds ``delay: 0`` to the options. Node writes none, and the hash of
        # both languages must be the same.
        del message.opts["delay"]
        await queue.backend.addJob(message)

    async def take(self, lane: str, token: str) -> Any:
        """Move the next message of ``lane`` to active under ``token``, without blocking.
        None when the queue has none."""
        queue = self.queue(lane)
        options = {"lockDuration": self._lock_ms}
        found, job_id, _, _ = await queue.backend.moveToActive(token, options)
        return self._bullmq.Job.fromJSON(queue, found, job_id) if found else None

    async def recover(self, lane: str, interval_ms: int) -> None:
        """Run the BullMQ stalled check of ``lane``. A message whose lock ended returns to
        wait."""
        await self.queue(lane).backend.moveStalledJobsToWait(self._max_stalls, interval_ms)

    async def close(self) -> None:
        await self.client.aclose()


class WakePublisher:
    """The send side: one ``WakeRedis`` on a private event loop, behind a lock. A thread with
    no running loop, such as one in a sync commit hook, runs a send to its end here.

    After a failed send, it refuses each send for ``stalledIntervalMs`` on ``clock``, so the
    senders that wait for the lock do not each wait for the Redis timeouts. The time is a
    cache of this process: another replica finds a dead Redis by its own failed send."""

    def __init__(self, config: BullMqConfig, clock: Clock) -> None:
        self._config = config
        self._clock = clock
        self._lock = threading.Lock()
        self._loop: asyncio.AbstractEventLoop | None = None
        self._redis: WakeRedis | None = None
        self._down_until = float("-inf")

    def run(self, call: Callable[[WakeRedis], Awaitable[None]]) -> None:
        """Run ``call`` with the client to its end. The thread must run no event loop. Raise
        ``queue.bullmq.down`` while the pause after a failed send lasts."""
        pause_ms = self._config.stalled_interval_ms
        with self._lock:
            if self._clock.timestamp() < self._down_until:
                raise LaunchwrightError(
                    "queue.bullmq.down",
                    f"A send to Redis failed less than {pause_ms} ms ago. No send runs.",
                )
            if self._loop is None or self._redis is None:
                self._redis = WakeRedis(self._config)
                self._loop = asyncio.new_event_loop()
            try:
                self._loop.run_until_complete(call(self._redis))
            except outage_errors():
                self._down_until = self._clock.timestamp() + pause_ms / 1000
                raise

    def close(self) -> None:
        with self._lock:
            loop, redis = self._loop, self._redis
            self._loop = self._redis = None
            if loop is None or redis is None:
                return
            try:
                loop.run_until_complete(redis.close())
            finally:
                loop.close()


def off_loop(call: Callable[[], None]) -> None:
    """Run the blocking ``call`` here, or on a new thread when this thread runs an event loop:
    the private loop of ``WakePublisher`` cannot run inside another loop."""
    try:
        asyncio.get_running_loop()
    except RuntimeError:
        call()
        return
    thread = threading.Thread(target=call, name="launchwright-queue-bullmq")
    thread.start()
    thread.join()


@dataclass(frozen=True)
class _Taken:
    """A wake message in the active list, with the lock token of its taker."""

    message: Any
    token: str


class BullMqQueueDriver(PostgresQueueDriver):
    """The ``postgres`` driver plus a BullMQ wake message for each job that becomes claimable.
    A wake message that cannot go out never fails the write: the row is saved already.

    ``clock`` times the reads of the wake queues. The job rows keep the database clock.
    """

    def __init__(
        self,
        cfg: Mapping[str, Any],
        connect: Connect | None = None,
        *,
        clock: Clock | None = None,
        result_max_bytes: int = MAX_RESULT_BYTES,
        effect_page_max: int = MAX_PAGE_LIMIT,
    ) -> None:
        """``result_max_bytes`` and ``effect_page_max`` are the limits of the ``postgres``
        driver: settings ``queue.resultMaxBytes`` and ``queue.effects.pageMax``."""
        config = BullMqConfig.model_validate(dict(cfg))
        super().__init__(
            config.rows(),
            connect,
            name="bullmq",
            result_max_bytes=result_max_bytes,
            effect_page_max=effect_page_max,
        )
        self.bullmq = config
        self._lanes = Lanes(config.lanes, config.default_lane)
        for lane in self._lanes.names:
            if ":" in lane:
                raise LaunchwrightError(
                    "queue.bullmq.lane",
                    f"lane '{lane}' has a colon, which BullMQ refuses in a queue name; rename"
                    " the lane",
                    context={"lane": lane},
                )
        self.poll_only = poll_only_patterns(config.poll_only)
        self._wake_clock: Clock = clock or SystemClock()
        self._publisher = WakePublisher(config, self._wake_clock)
        self._readers: dict[asyncio.AbstractEventLoop, WakeRedis] = {}
        self._readers_lock = threading.Lock()
        self._recovered: dict[str, float] = {}

    def lanes(self) -> Lanes:
        """The lane map of this entry: its ``lanes`` and ``defaultLane``."""
        return self._lanes

    def publish_wake(self, wake: Wake) -> None:
        """Send the wake message of ``wake`` to the wake queue of its lane. Blocking. A failure
        is a warning: the poll finds the job instead. A writer runner takes it as its ``wake``.
        A wake with no payload goes to the lane of its kind alone. A ``pollOnly`` kind gets
        none. A thread that runs an event loop gets ``queue.bullmq.loop``: the send would block
        the loop, so async code awaits ``wake``."""
        try:
            asyncio.get_running_loop()
        except RuntimeError:
            pass
        else:
            raise LaunchwrightError(
                "queue.bullmq.loop",
                "publish_wake blocks, and this thread runs an event loop; pass driver.wake to an"
                " async writer runner",
                context={"id": wake.id},
            )
        if any(fnmatchcase(wake.kind, pattern) for pattern in self.poll_only):
            return
        self._send(wake)

    def _send(self, wake: Wake) -> None:
        """Send one wake message. An outage is a warning. Any other error is a defect of the
        wake path, logged as an error with its stack. Neither fails the write: the row is
        saved, and the poll finds the job."""
        outage: tuple[type[Exception], ...] = (LaunchwrightError, *outage_errors())
        try:
            lane = self._lanes.lane_of(wake.kind, wake.payload)
            self._publisher.run(lambda redis: redis.add(lane, wake))
        except outage as error:
            code = f"{error.code}: " if isinstance(error, LaunchwrightError) else ""
            log.warning(
                "queue.bullmq.publish_failed id=%s: the poll finds the job instead (%s%r)",
                wake.id,
                code,
                error,
            )
        except Exception:
            # The row is saved, so a defect of the send only logs.
            log.exception(
                "queue.bullmq.publish_error id=%s: the poll finds the job instead", wake.id
            )

    async def wake(self, wake: Wake) -> None:
        """``publish_wake`` off the event loop."""
        await asyncio.to_thread(self.publish_wake, wake)

    async def _woken(self, wakes: list[Wake]) -> None:
        for one in wakes:
            await self.wake(one)

    def _reader(self) -> WakeRedis:
        """The read client of the running event loop."""
        loop = asyncio.get_running_loop()
        with self._readers_lock:
            for ended in [one for one in self._readers if one.is_closed()]:
                del self._readers[ended]
            found = self._readers.get(loop)
            if found is None:
                found = self._readers[loop] = WakeRedis(self.bullmq)
            return found

    async def _take(self, lanes: list[str], owner: str) -> _Taken | None:
        """Run the stalled check of each lane that is due for one, then take the first wake
        message of ``lanes``. Raise ``queue.bullmq.consume``."""
        token = f"{owner}:{uuid.uuid4()}"
        interval = self.bullmq.stalled_interval_ms
        try:
            redis = self._reader()
            for lane in lanes:
                now = self._wake_clock.timestamp()
                if now - self._recovered.get(lane, float("-inf")) >= interval / 1000:
                    self._recovered[lane] = now
                    await redis.recover(lane, interval)
            for lane in lanes:
                message = await redis.take(lane, token)
                if message is not None:
                    return _Taken(message, token)
        except redis_errors() as error:
            raise LaunchwrightError(
                "queue.bullmq.consume",
                "Cannot read the BullMQ wake queues.",
                context={"queues": [wake_queue(lane) for lane in lanes]},
            ) from error
        return None

    async def _settle(self, taken: _Taken, action: str) -> None:
        """End the take of one message: ``remove`` it, ``fail`` it, which removes it too, or
        give it ``back`` to wait. A failure is a warning: the stalled check ends the take."""
        message, token = taken.message, taken.token
        try:
            if action == "back":
                await message.moveToWait(token)
            elif action == "fail":
                reason = str(message.deferredFailure)
                await message.backend.moveToFailed(message, reason, True, token, False)
            else:
                await message.backend.moveToCompleted(message, None, True, token, False)
        except redis_errors() as error:
            log.warning(
                "queue.bullmq.settle_failed id=%s action=%s (%r)", message.id, action, error
            )

    async def wait_job(
        self,
        lanes: list[str] | None,
        kinds: list[str],
        owner: str,
        lease_ms: int,
        timeout_s: float,
        *,
        affinity: ClaimAffinity | None = None,
        only_affinity: bool = False,
        routes: LaneRoutes | None = None,
    ) -> ClaimedJob | None:
        """Read the wake queues of ``lanes`` (every lane when empty) until one has a message,
        claim its job and commit, then remove the message. None after ``timeout_s``, or for a
        stale or poison message. A failed claim gives the message back and raises
        ``queue.bullmq.claim``. A failed read raises ``queue.bullmq.consume``. A wake of a kind
        outside ``kinds`` goes back to its lane as a new message, and the wait goes on."""
        claims: ClaimFilter = {
            "affinity": affinity,
            "only_affinity": only_affinity,
            "routes": routes,
        }
        names = lanes or self._lanes.names
        deadline = self._wake_clock.timestamp() + timeout_s
        sent = SentWakes()
        while True:
            taken = await self._take(names, owner)
            read_on = False
            if taken is not None:
                if not await self._sent_again(taken, kinds):
                    return await self._claim_taken(taken, kinds, owner, lease_ms, claims)
                # A lane that holds only wakes of other kinds must not hide the other lanes.
                names = [*names[1:], *names[:1]]
                read_on = not sent.came_around(str(taken.message.id))
            left = deadline - self._wake_clock.timestamp()
            if left <= 0:
                return None
            if read_on:
                continue
            await self._wake_clock.sleep(min(self.bullmq.poll_slice_ms / 1000, left))

    async def _sent_again(self, taken: _Taken, kinds: list[str]) -> bool:
        """True for a wake of a kind outside ``kinds``. Its message is removed, and a new one goes
        out while the job still waits."""
        if taken.message.deferredFailure:
            return False
        try:
            message = wake_message(taken.message.data, "queue.bullmq.poison")
        except LaunchwrightError:
            # ``_claim_taken`` logs a poison message and removes it.
            return False
        if not message.left_out(kinds):
            return False
        try:
            again = await self._waiting_wake(message)
        except (LaunchwrightError, psycopg.Error) as error:
            await self._settle(taken, "back")
            raise self._claim_error(message.id, message.generation) from error
        # The new message has the BullMQ id of the taken one, so it goes out after the removal.
        await self._settle(taken, "remove")
        if again is not None:
            await self.wake(again)
        return True

    def _claim_error(self, job_id: str, generation: int) -> LaunchwrightError:
        return LaunchwrightError(
            "queue.bullmq.claim",
            f"Cannot claim job {job_id} of a wake message. The message is back in its queue.",
            context={"id": job_id, "generation": generation},
        )

    async def _claim_taken(
        self,
        taken: _Taken,
        kinds: list[str],
        owner: str,
        lease_ms: int,
        claims: ClaimFilter,
    ) -> ClaimedJob | None:
        """Claim the job of a taken message and remove the message. None for a stale message, a
        poison one and one that BullMQ gave up on."""
        if taken.message.deferredFailure:
            await self._settle(taken, "fail")
            return None
        try:
            message = wake_message(taken.message.data, "queue.bullmq.poison")
        except LaunchwrightError as error:
            log.warning(
                "%s queue=%s message=%s: the message is removed",
                error.code,
                taken.message.queueName,
                taken.message.id,
            )
            await self._settle(taken, "remove")
            return None
        job_id, generation = message.id, message.generation
        try:
            job = await self.claim_one(job_id, generation, kinds, owner, lease_ms, **claims)
        except (LaunchwrightError, psycopg.Error) as error:
            await self._settle(taken, "back")
            raise self._claim_error(message.id, message.generation) from error
        await self._settle(taken, "remove")
        return job

    async def aclose(self) -> None:
        """Close the read client of the running event loop, then ``close``."""
        with self._readers_lock:
            reader = self._readers.pop(asyncio.get_running_loop(), None)
        if reader is not None:
            await reader.close()
        await asyncio.to_thread(self.close)

    def close(self) -> None:
        """Close the send client and forget the read clients. A read client closes on its own
        event loop, through ``aclose``."""
        with self._readers_lock:
            self._readers.clear()
        off_loop(self._publisher.close)
