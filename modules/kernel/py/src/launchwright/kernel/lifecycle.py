"""The lifecycle of an app: readiness holds, the lame-duck window and the drain."""

from __future__ import annotations

import asyncio
import logging
import signal
from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass
from typing import Literal, NoReturn

import dishka

from .clock import Clock
from .errors import LaunchwrightError
from .settings import KernelLifecycleSettings

type LifecycleState = Literal["starting", "running", "draining", "stopped"]


@dataclass(frozen=True)
class DrainContext:
    """What a drain hook gets. ``deadline`` is the end of the drain in epoch seconds."""

    deadline: float


type DrainHook = Callable[[DrainContext], Awaitable[None]]


class Lifecycle:
    """The state of one app, its readiness holds and its drain hooks, as the TS ``Lifecycle``.

    ``make_container`` provides it at APP scope. A hook still open at the deadline is cancelled.
    """

    def __init__(self) -> None:
        self._state: LifecycleState = "starting"
        self._hooks: dict[str, DrainHook] = {}
        self._open: set[str] = set()
        self._booted = False
        self._waiters: list[tuple[asyncio.AbstractEventLoop, asyncio.Future[bool]]] = []

    @property
    def state(self) -> LifecycleState:
        return self._state

    @state.setter
    def state(self, value: LifecycleState) -> None:
        self._state = value
        if value == "starting":
            return
        waiters, self._waiters = self._waiters, []
        for loop, future in waiters:
            loop.call_soon_threadsafe(_settle, future, value == "running")

    @property
    def draining(self) -> bool:
        return self._state == "draining"

    @property
    def ready(self) -> bool:
        return self._state == "running"

    @property
    def holds(self) -> tuple[str, ...]:
        return tuple(sorted(self._open))

    def hold(self, name: str) -> Callable[[], None]:
        """Keep the app ``starting`` until the returned function runs. Raises
        ``kernel.lifecycle.hold`` after the start and for a second open hold of one name."""
        if self._state != "starting":
            raise LaunchwrightError(
                "kernel.lifecycle.hold",
                f"readiness hold '{name}' cannot open: the app is {self._state}",
                context={"hold": name, "state": self._state},
            )
        if name in self._open:
            raise LaunchwrightError(
                "kernel.lifecycle.hold",
                f"a readiness hold named '{name}' is open",
                context={"hold": name},
            )
        self._open.add(name)

        def release() -> None:
            if name in self._open:
                self._open.discard(name)
                self._settle()

        return release

    async def when_ready(self) -> bool:
        """True when the app turns ``running``, False when it drains or stops first."""
        if self._state != "starting":
            return self._state == "running"
        loop = asyncio.get_running_loop()
        future: asyncio.Future[bool] = loop.create_future()
        self._waiters.append((loop, future))
        return await future

    def mark_booted(self) -> None:
        """The end of the boot. The app turns ``running`` when no hold is open."""
        self._booted = True
        self._settle()

    def _settle(self) -> None:
        if self._state == "starting" and self._booted and not self._open:
            self.state = "running"

    def on_drain(self, name: str, hook: DrainHook) -> Callable[[], None]:
        """Add a drain hook. Returns a function that removes it. Raises
        ``kernel.lifecycle.duplicate`` for a second hook of one name."""
        if name in self._hooks:
            raise LaunchwrightError(
                "kernel.lifecycle.duplicate",
                f"a drain hook named '{name}' exists",
                context={"hook": name},
            )
        self._hooks[name] = hook

        def remove() -> None:
            if self._hooks.get(name) is hook:
                del self._hooks[name]

        return remove

    async def drain(
        self, times: KernelLifecycleSettings, log: logging.Logger, clock: Clock
    ) -> None:
        """Set ``draining``, wait ``lame_duck_ms``, then run every hook at once up to ``drain_ms``.

        Raises ``kernel.drain`` after the hooks end when a hook failed. A cancelled drain cancels
        each open hook.
        """
        self.state = "draining"
        names = list(self._hooks)
        log.info(
            "kernel.drain.start",
            extra={"lameDuckMs": times.lame_duck_ms, "drainMs": times.drain_ms, "hooks": names},
        )
        await clock.sleep(times.lame_duck_ms / 1000)
        context = DrainContext(clock.timestamp() + times.drain_ms / 1000)
        errors: list[LaunchwrightError] = []
        tasks = {
            name: asyncio.create_task(_run_hook(name, hook, context, errors))
            for name, hook in self._hooks.items()
        }
        timer = asyncio.create_task(clock.sleep(times.drain_ms / 1000))
        hooks = asyncio.create_task(_all(list(tasks.values())))
        try:
            await asyncio.wait([hooks, timer], return_when=asyncio.FIRST_COMPLETED)
        except asyncio.CancelledError:
            hooks.cancel()
            timer.cancel()
            await asyncio.gather(hooks, timer, return_exceptions=True)
            raise
        open_hooks = [name for name, task in tasks.items() if not task.done()]
        if open_hooks:
            hooks.cancel()
            log.warning(
                "kernel.drain.deadline", extra={"drainMs": times.drain_ms, "open": open_hooks}
            )
        timer.cancel()
        await asyncio.gather(hooks, timer, return_exceptions=True)
        log.info("kernel.drain.end", extra={"open": open_hooks, "errors": len(errors)})
        if errors:
            raise LaunchwrightError(
                "kernel.drain",
                "drain failed: " + "; ".join(e.message for e in errors),
                context={"hooks": [e.context["hook"] for e in errors]},
            ) from (errors[0] if len(errors) == 1 else ExceptionGroup("drain hooks", errors))


async def _all(tasks: list[asyncio.Task[None]]) -> None:
    await asyncio.gather(*tasks)


async def _run_hook(
    name: str, hook: DrainHook, context: DrainContext, errors: list[LaunchwrightError]
) -> None:
    try:
        await hook(context)
    except Exception as error:  # noqa: BLE001 - the drain reports each failed hook
        failure = LaunchwrightError(
            "kernel.drain", f"drain hook '{name}' failed: {error}", context={"hook": name}
        )
        failure.__cause__ = error
        errors.append(failure)


def _settle(future: asyncio.Future[bool], value: bool) -> None:
    if not future.done():
        future.set_result(value)


STOP_SIGNALS: tuple[signal.Signals, ...] = (signal.SIGTERM, signal.SIGINT)
EXIT_AGAIN = 130
"""The exit code after a second signal, as a shell gives after SIGINT."""


class SignalStop:
    """The stop of a process on signals: the first signal runs ``stop``, a second one cancels it.

    Create it on the loop that runs ``stop``. ``notify`` is safe from any thread.
    """

    def __init__(self, stop: Callable[[], Awaitable[None]], log: logging.Logger) -> None:
        self.loop = asyncio.get_running_loop()
        self.error: BaseException | None = None
        self._stop = stop
        self._log = log
        self._first: asyncio.Future[None] = self.loop.create_future()
        self._task: asyncio.Future[None] | None = None
        self._again = False

    def notify(self, signum: int) -> None:
        self.loop.call_soon_threadsafe(self.on_signal, signum)

    def on_signal(self, signum: int) -> None:
        """Handle one signal on the loop of the stop."""
        name = signal.Signals(signum).name
        if not self._first.done():
            self._log.info("kernel.signal", extra={"signal": name})
            self._first.set_result(None)
        elif not self._again:
            self._again = True
            self._log.warning("kernel.signal.again", extra={"signal": name})
            if self._task is not None:
                self._task.cancel()

    def install(self, signals: Sequence[signal.Signals], *, on_loop: bool) -> Callable[[], None]:
        """Send ``signals`` to this stop and return the function that puts the old handlers back.

        With ``on_loop`` the handlers sit on the loop, which then runs in the main thread. Without
        it, or where the loop has none (Windows), ``signal.signal`` handlers call ``notify``.
        Raises ``kernel.signal.thread`` outside the main thread.
        """
        previous = {sig: signal.getsignal(sig) for sig in signals}
        on_the_loop: list[signal.Signals] = []
        by_signal: list[signal.Signals] = []

        def restore() -> None:
            for sig in on_the_loop:
                self.loop.remove_signal_handler(sig)
            for sig in [*on_the_loop, *by_signal]:
                handler = previous[sig]
                signal.signal(sig, handler if handler is not None else signal.SIG_DFL)

        try:
            if on_loop:
                try:
                    for sig in signals:
                        self.loop.add_signal_handler(sig, self.on_signal, sig)
                        on_the_loop.append(sig)
                except NotImplementedError:
                    on_loop = False
            if not on_loop:
                for sig in signals:
                    signal.signal(sig, lambda signum, _frame: self.notify(signum))
                    by_signal.append(sig)
        except (ValueError, RuntimeError) as error:
            restore()
            raise LaunchwrightError(
                "kernel.signal.thread",
                f"cannot handle signals here: {error}; call run_until_signal in the main thread",
            ) from error
        self._log.info("kernel.signal.wait", extra={"signals": [sig.name for sig in signals]})
        return restore

    async def wait(self) -> int:
        """Wait for the first signal, run ``stop`` and give the exit code: 0 after the stop, 1
        after a failed stop (``error`` holds the failure), ``EXIT_AGAIN`` after a second signal."""
        await self._first
        if self._again:
            return EXIT_AGAIN
        self._task = asyncio.ensure_future(self._stop())
        await asyncio.wait([self._task])
        if self._task.cancelled():
            return EXIT_AGAIN
        self.error = self._task.exception()
        if self.error is None:
            return 0
        self._log.error("kernel.stop.failed", extra={"error": str(self.error)})
        return 1


async def run_until_signal(
    container: dishka.AsyncContainer, signals: Sequence[signal.Signals] = STOP_SIGNALS
) -> NoReturn:
    """Wait for SIGTERM or SIGINT, then stop the app as ``stop_container`` does and exit.

    The first signal drains with ``kernel.lifecycle`` and exits 0, or 1 when the stop fails. A
    second signal cancels the drain and exits ``EXIT_AGAIN``. The old handlers come back first.
    """
    from .provider import stop_container  # provider imports this module

    stopper = SignalStop(lambda: stop_container(container), await container.get(logging.Logger))
    restore = stopper.install(signals, on_loop=True)
    try:
        code = await stopper.wait()
    finally:
        restore()
    raise SystemExit(code) from stopper.error
