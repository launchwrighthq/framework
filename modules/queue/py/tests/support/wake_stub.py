"""An in-memory broker for the rabbitmq driver. TS twin: ``support/amqp-stub.mts``.

Each queue keeps its messages in order. A rejected message goes to ``dead``, and a released one
goes back to the front of its queue.
"""

from __future__ import annotations

import threading
from collections import deque
from dataclasses import dataclass, field


@dataclass
class StubDelivery:
    """One message that a channel took from ``queue``."""

    stub: WakeStub
    queue: str
    body: bytes
    outcome: str | None = None

    def ack(self) -> None:
        self.outcome = "ack"

    def reject(self) -> None:
        self.outcome = "reject"
        self.stub.dead.append(self.body)

    def release(self) -> None:
        self.outcome = "release"
        with self.stub.ready:
            self.stub.queues.setdefault(self.queue, deque()).appendleft(self.body)
            self.stub.ready.notify_all()


@dataclass
class WakeStub:
    """A shared broker. ``channel()`` gives one channel on it; ``opened`` counts them."""

    queues: dict[str, deque[bytes]] = field(default_factory=dict)
    dead: list[bytes] = field(default_factory=list)
    taken: list[StubDelivery] = field(default_factory=list)
    opened: int = 0
    fail_open: bool = False
    fail_publish: bool = False
    ready: threading.Condition = field(default_factory=threading.Condition)

    def channel(self) -> WakeStubChannel:
        if self.fail_open:
            raise OSError("ECONNREFUSED")
        self.opened += 1
        return WakeStubChannel(self)

    def sent(self, queue: str) -> list[bytes]:
        """The messages that wait in ``queue``."""
        return list(self.queues.get(queue, ()))


@dataclass
class WakeStubChannel:
    stub: WakeStub
    closed: bool = False

    def publish(self, queue: str, body: bytes) -> None:
        if self.stub.fail_publish:
            raise OSError("EPIPE")
        with self.stub.ready:
            self.stub.queues.setdefault(queue, deque()).append(body)
            self.stub.ready.notify_all()

    def get(self, queues: list[str], timeout_s: float) -> StubDelivery | None:
        def first() -> str | None:
            return next((q for q in queues if self.stub.queues.get(q)), None)

        with self.stub.ready:
            if not self.stub.ready.wait_for(lambda: first() is not None, timeout_s):
                return None
            queue = first()
            if queue is None:
                return None
            found = StubDelivery(self.stub, queue, self.stub.queues[queue].popleft())
            self.stub.taken.append(found)
            return found

    def close(self) -> None:
        self.closed = True
