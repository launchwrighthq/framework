"""The ``rabbitmq`` queue driver. TS twin: ``drivers/queue/rabbitmq.mts``.

Jobs live in Postgres rows, as with the ``postgres`` driver. RabbitMQ carries a wake message
``{id, generation}`` per job that becomes claimable, on the quorum queue ``<project>.<lane>`` of
the job kind. A worker claims the row and commits, then acknowledges the message. A
message that fails to decode, or passes the delivery limit, goes to the dead-letter queue
``<project>.dead``. The row stays the truth, and the claim poll finds a job whose wake was lost.
"""

from __future__ import annotations

import asyncio
import json
import logging
import math
import threading
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from fnmatch import fnmatchcase
from typing import Any, Protocol

import pika  # type: ignore[import-untyped]
import psycopg
from launchwright.kernel import Clock, LaunchwrightError, SectionModel, SystemClock
from pika.exceptions import (  # type: ignore[import-untyped]
    AMQPChannelError,
    AMQPConnectionError,
    AMQPError,
    ConnectionWrongStateError,
)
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
    WakeMessage,
    wake_body,
    wake_message,
)
from .postgres import ClaimFilter, Connect, PostgresConfig, PostgresQueueDriver, poll_only_patterns

log = logging.getLogger("launchwright.queue.rabbitmq")

#: How long ``PikaWake.get`` sleeps between two polls of its queues.
POLL_SLICE_S = 0.1


def lane_arguments(project: str, delivery_limit: int) -> dict[str, Any]:
    """The arguments of a lane queue, the same as in TS: a quorum queue with a delivery limit and
    the dead-letter exchange ``<project>.dead``."""
    return {
        "x-queue-type": "quorum",
        "x-delivery-limit": delivery_limit,
        "x-dead-letter-exchange": f"{project}.dead",
    }


class RabbitMqConfig(SectionModel):
    """Config of the ``rabbitmq`` driver.

    ``url`` is the AMQP URL, as in TS. ``dbUrl`` is the Postgres URL of the job rows; the
    provider takes ``db.url`` when it is absent. ``table``, ``inboundTable``, ``effectsTable`` and
    ``pausesTable`` are the physical table names. ``project`` names the queues. ``lanes`` and
    ``defaultLane`` come from settings ``queue.lanes`` and ``queue.defaultLane``. ``pollOnly``
    holds kind patterns, without a payload rule, whose jobs get no wake message: a worker claims
    them by poll. ``pollSliceMs`` is the sleep between two polls of the queues.
    """

    model_config = ConfigDict(extra="forbid", alias_generator=to_camel, populate_by_name=True)

    url: str = Field(min_length=1)
    db_url: str = Field(min_length=1)
    table: str = Field(default="queue_jobs", pattern=r"^[a-z_][a-z0-9_]{0,62}$")
    inbound_table: str = Field(default="queue_inbound", pattern=r"^[a-z_][a-z0-9_]{0,62}$")
    effects_table: str = Field(default="queue_effects", pattern=r"^[a-z_][a-z0-9_]{0,62}$")
    pauses_table: str = Field(default="queue_pauses", pattern=r"^[a-z_][a-z0-9_]{0,62}$")
    project: str = Field(default="lw", pattern=r"^[a-z0-9][a-z0-9_.-]{0,100}$")
    lanes: dict[str, list[str]] = Field(default_factory=dict)
    default_lane: str = DEFAULT_LANE
    delivery_limit: int = Field(default=5, gt=0)
    poll_only: list[str] = Field(default_factory=list)
    poll_slice_ms: int = Field(default=round(POLL_SLICE_S * 1000), gt=0)


class Delivery(Protocol):
    """One wake message that the channel holds until ``ack``, ``reject`` or ``release``."""

    body: bytes

    def ack(self) -> None: ...

    def reject(self) -> None:
        """Refuse the message: it goes to the dead-letter queue."""
        ...

    def release(self) -> None:
        """Give the message back to its queue. It counts toward the delivery limit."""
        ...


class WakeChannel(Protocol):
    """One blocking AMQP channel. Tests pass a stub."""

    def publish(self, queue: str, body: bytes) -> None: ...

    def get(self, queues: list[str], timeout_s: float) -> Delivery | None:
        """Wait for one message on any of ``queues``, at most ``timeout_s``."""
        ...

    def close(self) -> None: ...


type WakeConnect = Callable[[], WakeChannel]


@dataclass
class PikaDelivery:
    """A ``Delivery`` of ``PikaWake``."""

    wake: PikaWake
    tag: int
    body: bytes

    def ack(self) -> None:
        self.wake.settle(lambda channel: channel.basic_ack(self.tag))

    def reject(self) -> None:
        self.wake.settle(lambda channel: channel.basic_reject(self.tag, requeue=False))

    def release(self) -> None:
        self.wake.settle(lambda channel: channel.basic_nack(self.tag, requeue=True))


class PikaWake:
    """A ``WakeChannel`` on a pika ``BlockingConnection``. One lock guards the connection, which
    is not thread-safe.

    An idle ``BlockingConnection`` answers no heartbeat, so the broker closes it after its
    heartbeat timeout. Before each call, the channel reads the pending frames and opens a new
    connection when the old one is closed. A close during ``publish`` or ``get`` opens a new
    connection and runs the call once more; a second wake message is harmless.
    """

    def __init__(
        self, url: str, project: str, delivery_limit: int, poll_slice_s: float = POLL_SLICE_S
    ) -> None:
        self._params = pika.URLParameters(url)
        self._slice = poll_slice_s
        self._project = project
        self._limit = delivery_limit
        self._lock = threading.Lock()
        self._conn: Any = None
        self._channel: Any = None
        self._declared: set[str] = set()
        self._open()

    def _open(self) -> None:
        self._conn = pika.BlockingConnection(self._params)
        self._channel = self._conn.channel()
        self._channel.basic_qos(prefetch_count=1)
        dead = f"{self._project}.dead"
        self._channel.exchange_declare(dead, exchange_type="fanout", durable=True)
        self._channel.queue_declare(dead, durable=True, arguments={"x-queue-type": "quorum"})
        self._channel.queue_bind(dead, dead)
        self._declared = set()

    def _declare(self, queue: str) -> None:
        if queue not in self._declared:
            arguments = lane_arguments(self._project, self._limit)
            self._channel.queue_declare(queue, durable=True, arguments=arguments)
            self._declared.add(queue)

    def _reopen(self, error: AMQPError) -> None:
        log.info("rabbitmq wake connection closed, opening a new one: %r", error)
        if self._conn.is_open:
            self._conn.close()
        self._open()

    def _ready(self) -> None:
        """Answer the pending heartbeats; open a new connection when the broker closed it."""
        try:
            if self._conn.is_open:
                self._conn.process_data_events(time_limit=0)
            if not self._conn.is_open or not self._channel.is_open:
                raise ConnectionWrongStateError("the wake connection is closed")
        except (AMQPConnectionError, AMQPChannelError) as error:
            self._reopen(error)

    def _run[T](self, call: Callable[[], T]) -> T:
        with self._lock:
            self._ready()
            try:
                return call()
            except (AMQPConnectionError, AMQPChannelError) as error:
                self._reopen(error)
                return call()

    def settle(self, action: Callable[[Any], None]) -> None:
        """Run an ack, reject or nack on the channel. After a reconnect the tag is gone, and
        the broker delivers the message again; the worker then drops it as stale."""
        with self._lock:
            action(self._channel)

    def publish(self, queue: str, body: bytes) -> None:
        props = pika.BasicProperties(content_type="application/json", delivery_mode=2)

        def send() -> None:
            self._declare(queue)
            self._channel.basic_publish("", queue, body, props)

        self._run(send)

    def get(self, queues: list[str], timeout_s: float) -> Delivery | None:
        for _ in range(max(1, math.ceil(timeout_s / self._slice))):
            found = self._run(lambda: self._take(queues))
            if found is not None:
                return found
            with self._lock:
                self._conn.sleep(self._slice)
        return None

    def _take(self, queues: list[str]) -> Delivery | None:
        for queue in queues:
            self._declare(queue)
            method, _, body = self._channel.basic_get(queue, auto_ack=False)
            if method is not None:
                return PikaDelivery(self, method.delivery_tag, body)
        return None

    def close(self) -> None:
        with self._lock:
            if self._conn.is_open:
                self._conn.close()


def decode(body: bytes) -> WakeMessage:
    """The id, the generation and the kind of a wake. Raise ``queue.rabbitmq.message``."""
    try:
        message = json.loads(body)
    except ValueError as error:
        raise LaunchwrightError(
            "queue.rabbitmq.message", "a wake message is not {id, generation} JSON"
        ) from error
    return wake_message(message, "queue.rabbitmq.message")


class RabbitMqQueueDriver(PostgresQueueDriver):
    """The ``postgres`` driver plus a wake message for each job that becomes claimable. A wake
    message that cannot go out never fails the write: the row is saved already."""

    def __init__(
        self,
        cfg: Mapping[str, Any],
        connect: Connect | None = None,
        *,
        wake: WakeConnect | None = None,
        clock: Clock | None = None,
        result_max_bytes: int = MAX_RESULT_BYTES,
        effect_page_max: int = MAX_PAGE_LIMIT,
    ) -> None:
        """``result_max_bytes`` and ``effect_page_max`` are the limits of the ``postgres``
        driver: settings ``queue.resultMaxBytes`` and ``queue.effects.pageMax``. ``clock`` times
        the wait for a wake message. The job rows keep the database clock."""
        config = RabbitMqConfig.model_validate(dict(cfg))
        super().__init__(
            PostgresConfig(
                url=config.db_url,
                table=config.table,
                inbound_table=config.inbound_table,
                effects_table=config.effects_table,
                pauses_table=config.pauses_table,
            ),
            connect,
            name="rabbitmq",
            result_max_bytes=result_max_bytes,
            effect_page_max=effect_page_max,
        )
        self.rabbit = config
        self._lanes = Lanes(config.lanes, config.default_lane)
        self.poll_only = poll_only_patterns(config.poll_only)
        self._open = wake or (
            lambda: PikaWake(
                config.url, config.project, config.delivery_limit, config.poll_slice_ms / 1000
            )
        )
        self._wake_clock: Clock = clock or SystemClock()
        self._publisher: WakeChannel | None = None
        self._consumer: WakeChannel | None = None

    def lanes(self) -> Lanes:
        """The lane map of this entry: its ``lanes`` and ``defaultLane``."""
        return self._lanes

    def queue_of(self, lane: str) -> str:
        """The queue of ``lane``: ``<project>.<lane>``."""
        return f"{self.rabbit.project}.{lane}"

    def _channel(self, role: str) -> WakeChannel:
        found = self._publisher if role == "publish" else self._consumer
        if found is not None:
            return found
        try:
            opened = self._open()
        except (AMQPError, OSError) as error:
            raise LaunchwrightError(
                "queue.rabbitmq.connect",
                "Cannot open the RabbitMQ wake channel.",
                context={"key": "url"},
            ) from error
        if role == "publish":
            self._publisher = opened
        else:
            self._consumer = opened
        return opened

    def _drop(self, role: str) -> None:
        if role == "publish":
            self._publisher = None
        else:
            self._consumer = None

    def publish_wake(self, wake: Wake) -> None:
        """Send the wake message of ``wake`` to the queue of its lane. Blocking. A failure is a
        warning: the poll finds the job instead. A writer runner takes it as its ``wake``. A
        wake with no payload goes to the lane of its kind alone. A ``pollOnly`` kind gets none."""
        if any(fnmatchcase(wake.kind, pattern) for pattern in self.poll_only):
            return
        queue = self.queue_of(self._lanes.lane_of(wake.kind, wake.payload))
        body = json.dumps(wake_body(wake)).encode()
        try:
            self._channel("publish").publish(queue, body)
        except LaunchwrightError as error:
            log.warning("%s: the poll finds the job instead (%r)", error.code, error.__cause__)
        except (AMQPError, OSError) as error:
            self._drop("publish")
            log.warning("queue.rabbitmq.publish: the poll finds the job instead (%r)", error)

    async def wake(self, wake: Wake) -> None:
        """``publish_wake`` off the event loop."""
        await asyncio.to_thread(self.publish_wake, wake)

    async def _woken(self, wakes: list[Wake]) -> None:
        for one in wakes:
            await self.wake(one)

    def _wait(self, queues: list[str], timeout_s: float) -> Delivery | None:
        try:
            return self._channel("consume").get(queues, timeout_s)
        except (AMQPError, OSError) as error:
            self._drop("consume")
            raise LaunchwrightError(
                "queue.rabbitmq.consume",
                "Cannot read the RabbitMQ lane queues.",
                context={"queues": queues},
            ) from error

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
        """Wait for one wake message on the queues of ``lanes`` (every lane when empty), claim
        its job and commit, then acknowledge the message. None after ``timeout_s``, or for a
        stale or poison message. A failed claim gives the message back and raises. A wake of a
        kind outside ``kinds`` goes back to its lane as a new message, and the wait goes on."""
        claims: ClaimFilter = {
            "affinity": affinity,
            "only_affinity": only_affinity,
            "routes": routes,
        }
        queues = [self.queue_of(lane) for lane in (lanes or self._lanes.names)]
        deadline = self._wake_clock.timestamp() + timeout_s
        left = timeout_s
        sent = SentWakes()
        while True:
            delivery = await asyncio.to_thread(self._wait, queues, max(0.0, left))
            if delivery is None:
                return None
            try:
                message = decode(delivery.body)
            except LaunchwrightError as error:
                log.warning("%s: the message goes to the dead-letter queue", error.code)
                await asyncio.to_thread(delivery.reject)
                return None
            job: ClaimedJob | None = None
            left_out = message.left_out(kinds)
            try:
                if left_out:
                    again = await self._waiting_wake(message)
                    if again is not None:
                        await self.wake(again)
                else:
                    job_id, generation = message.id, message.generation
                    job = await self.claim_one(job_id, generation, kinds, owner, lease_ms, **claims)
            except (LaunchwrightError, psycopg.Error):
                await asyncio.to_thread(delivery.release)
                raise
            await asyncio.to_thread(delivery.ack)
            left = deadline - self._wake_clock.timestamp()
            if not left_out or left <= 0:
                return job
            # A lane that holds only wakes of other kinds must not hide the other lanes, nor make
            # this loop spin.
            queues = [*queues[1:], *queues[:1]]
            if not sent.came_around(f"{message.id}.{message.generation}"):
                continue
            await self._wake_clock.sleep(min(self.rabbit.poll_slice_ms / 1000, left))
            left = deadline - self._wake_clock.timestamp()

    def close(self) -> None:
        """Close both channels."""
        for channel in (self._publisher, self._consumer):
            if channel is not None:
                channel.close()
        self._publisher = self._consumer = None
