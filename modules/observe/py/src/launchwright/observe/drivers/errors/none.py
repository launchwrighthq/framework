"""The ``none`` error tracker: the default when a project has no error tracker."""

from __future__ import annotations

from typing import Any

from launchwright.kernel import BaseDriver
from launchwright.observe.drivers.errors.contract import SPEC_VERSION, ErrorContext
from launchwright.observe.services.exception import build_event


class NoneErrorTracker(BaseDriver):
    """Builds the event and drops it."""

    def __init__(self, cfg: dict[str, Any] | None = None) -> None:
        super().__init__("none", SPEC_VERSION, [])

    async def capture(self, error: object, context: ErrorContext | None = None) -> str:
        return str(build_event(error, context)["event_id"])

    async def flush(self) -> None:
        return None
