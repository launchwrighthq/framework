"""The error tracker interface. It mirrors ``drivers/errors/contract.mts``."""

from __future__ import annotations

from typing import Any, Literal, Protocol, TypedDict, runtime_checkable

SPEC_VERSION = "1"
"""The version of the error tracker interface. A breaking change bumps it."""

CAPABILITIES = ("export",)
"""``export``: capture() sends the event somewhere. The ``none`` tracker lacks it."""

type ErrorLevel = Literal["fatal", "error", "warning", "info"]


class ErrorContext(TypedDict, total=False):
    """What a caller knows about an error. A tracker redacts secret keys before it sends."""

    level: ErrorLevel
    tags: dict[str, str]
    extra: dict[str, Any]
    user: dict[str, str]
    request: dict[str, Any]


@runtime_checkable
class ErrorTracker(Protocol):
    """An error tracker. ``capture`` returns the event id: 32 lower-case hex characters.

    A failed send raises ``LaunchwrightError`` with code ``observe.errors.send``.
    """

    name: str
    spec_version: str
    capabilities: frozenset[str]

    def supports(self, cap: str) -> bool: ...

    async def capture(self, error: object, context: ErrorContext | None = None) -> str: ...

    async def flush(self) -> None: ...
