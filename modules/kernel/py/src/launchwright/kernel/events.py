"""In-process events. The queue module sets a transport to add an outbox."""

from __future__ import annotations

import inspect
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any

from .errors import LaunchwrightError

type Handler[T] = Callable[[T], Awaitable[None] | None]
type Transport = Callable[[str, Any], Awaitable[None]]


@dataclass(frozen=True)
class EventDef[T]:
    """A named event. ``T`` is the payload type."""

    name: str


def define_event(name: str) -> EventDef[Any]:
    """Define an event. Annotate the result to type the payload: ``E: EventDef[P] = ...``."""
    return EventDef(name)


class EventBus:
    """Runs handlers by event name.

    Without a transport, ``emit`` runs the handlers in process, in the order they were added.
    With a transport, ``emit`` hands the event to the transport, and the consumer of the
    transport calls ``dispatch``.
    """

    def __init__(self) -> None:
        self._handlers: dict[str, list[Handler[Any]]] = {}
        self._transport: Transport | None = None

    def on[T](self, event: EventDef[T], handler: Handler[T]) -> Callable[[], None]:
        """Add a handler. The returned function removes it."""
        handlers = self._handlers.setdefault(event.name, [])
        handlers.append(handler)

        def off() -> None:
            if handler in handlers:
                handlers.remove(handler)

        return off

    async def emit[T](self, event: EventDef[T], payload: T) -> None:
        if self._transport is not None:
            await self._transport(event.name, payload)
            return
        await self.dispatch(event.name, payload)

    async def dispatch(self, name: str, payload: Any) -> None:
        """Run the handlers of event ``name`` in process."""
        for handler in list(self._handlers.get(name, ())):
            try:
                result = handler(payload)
                if inspect.isawaitable(result):
                    await result
            except Exception as e:
                raise LaunchwrightError(
                    "kernel.event.handler",
                    f"a handler of event '{name}' failed",
                    context={"event": name, "handler": getattr(handler, "__qualname__", "?")},
                ) from e

    def set_transport(self, transport: Transport) -> None:
        self._transport = transport
