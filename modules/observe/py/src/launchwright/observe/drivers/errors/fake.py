"""The ``fake`` error tracker: keeps every event in memory, for tests."""

from __future__ import annotations

import asyncio
from typing import Any

from launchwright.kernel import BaseDriver, LaunchwrightError, Stamp, dev_stamp
from launchwright.observe.drivers.errors.contract import SPEC_VERSION, ErrorContext
from launchwright.observe.services.exception import build_event


class FakeErrorTracker(BaseDriver):
    """Keeps every event after redaction in ``events``. Each event records the release id of the
    stamp in ``release``, as the sentry driver sends it.

    ``flushes`` counts the ``flush`` calls. While ``failures`` is above 0, a capture takes one
    off and raises ``observe.errors.send``. While ``flush_failures`` is above 0, a flush does
    the same. With ``hold`` set, a capture waits for that event.
    """

    def __init__(
        self,
        cfg: dict[str, Any] | None = None,
        *,
        stamp: Stamp | None = None,
        flush_failures: int = 0,
    ) -> None:
        super().__init__("fake", SPEC_VERSION, ["export"])
        self.events: list[dict[str, Any]] = []
        self.release = (stamp if stamp is not None else dev_stamp()).release
        self.flushes = 0
        self.failures = 0
        self.flush_failures = flush_failures
        self.hold: asyncio.Event | None = None

    async def capture(self, error: object, context: ErrorContext | None = None) -> str:
        if self.hold is not None:
            await self.hold.wait()
        if self.failures > 0:
            self.failures -= 1
            raise LaunchwrightError("observe.errors.send", "fake: the send failed")
        event = build_event(error, context, release=self.release)
        self.events.append(event)
        return str(event["event_id"])

    async def flush(self) -> None:
        self.flushes += 1
        if self.flush_failures > 0:
            self.flush_failures -= 1
            raise LaunchwrightError("observe.errors.send", "fake: the flush failed")
