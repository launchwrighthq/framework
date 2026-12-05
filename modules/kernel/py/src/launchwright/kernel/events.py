"""In-process events. The queue module sets a transport to add an outbox."""

from __future__ import annotations

import asyncio
import inspect
import logging
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any

from .errors import LaunchwrightError

type Handler[T] = Callable[[T], Awaitable[None] | None]
type Transport = Callable[..., Awaitable[None]]
type Deliver = Callable[[Awaitable[bool] | None], None]
"""Starts the delivery of one event. With an awaitable, the delivery first awaits it, and goes
on only when it gives True: the commit succeeded."""
type CommitHook = Callable[[Any, Deliver], bool | None]
"""Keeps ``deliver`` until the transaction of ``conn`` commits, and drops it on a rollback.
Gives True when it keeps it, False when it does not know the type of ``conn``, and None when
``conn`` holds no open transaction, so the bus delivers at once."""

_log = logging.getLogger("launchwright.events")
_commit_hooks: list[CommitHook] = []


def add_commit_hook(hook: CommitHook) -> Callable[[], None]:
    """Add a commit hook for ``emit(..., conn=...)``. A second add of one hook adds nothing.
    The db module adds the hook of the SQLAlchemy sessions and connections. The returned
    function removes the hook."""
    if hook not in _commit_hooks:
        _commit_hooks.append(hook)

    def off() -> None:
        if hook in _commit_hooks:
            _commit_hooks.remove(hook)

    return off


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
        self._pending: set[asyncio.Future[None]] = set()

    def on[T](self, event: EventDef[T], handler: Handler[T]) -> Callable[[], None]:
        """Add a handler. The returned function removes it."""
        handlers = self._handlers.setdefault(event.name, [])
        handlers.append(handler)

        def off() -> None:
            if handler in handlers:
                handlers.remove(handler)

        return off

    async def emit[T](self, event: EventDef[T], payload: T, *, conn: Any = None) -> None:
        """Send one event. ``conn`` is the open transaction of the change that the event
        reports. The transport gets it, so the outbox writes the event row in it. Without a
        transport, the handlers run after ``conn`` commits, and never after a rollback. A
        handler that fails after the commit is logged as ``kernel.event.handler``, because the
        commit has returned. Raise ``kernel.event.executor`` when no commit hook takes
        ``conn``."""
        if self._transport is not None:
            if conn is None:
                await self._transport(event.name, payload)
            else:
                await self._transport(event.name, payload, conn=conn)
            return
        if conn is None or not self._handlers.get(event.name):
            await self.dispatch(event.name, payload)
            return
        deliver = self._deliverer(event.name, payload)
        for hook in list(_commit_hooks):
            kept = hook(conn, deliver)
            if kept is None:
                await self.dispatch(event.name, payload)
                return
            if kept:
                return
        raise LaunchwrightError(
            "kernel.event.executor",
            f"No commit hook takes a {type(conn).__name__} for event '{event.name}'. Pass a"
            " SQLAlchemy AsyncConnection or AsyncSession with launchwright.db installed, or set"
            " the outbox transport.",
            context={"event": event.name, "executor": type(conn).__name__},
        )

    def _deliverer(self, name: str, payload: Any) -> Deliver:
        def deliver(committed: Awaitable[bool] | None = None) -> None:
            task = asyncio.ensure_future(self._deliver_after(name, payload, committed))
            self._pending.add(task)
            task.add_done_callback(self._pending.discard)

        return deliver

    async def _deliver_after(
        self, name: str, payload: Any, committed: Awaitable[bool] | None
    ) -> None:
        if committed is not None and not await committed:
            return
        try:
            await self.dispatch(name, payload)
        except LaunchwrightError as error:
            _log.error("%s: %s", error.code, error.message, exc_info=error)

    async def settled(self) -> None:
        """Wait until every delivery that a commit started has ended."""
        while self._pending:
            await asyncio.gather(*list(self._pending))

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
