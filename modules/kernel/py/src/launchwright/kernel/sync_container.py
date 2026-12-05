"""The container of one app for sync code."""

from __future__ import annotations

import asyncio
import concurrent.futures
import logging
import signal
from collections.abc import Mapping, Sequence
from pathlib import Path
from types import TracebackType
from typing import Any, NoReturn

import dishka
from dishka.exceptions import NoFactoryError

from .apps import App, AppProcess
from .errors import LaunchwrightError
from .lifecycle import STOP_SIGNALS, SignalStop
from .provider import (
    Provider,
    _token,
    app_providers,
    bindings,
    make_container,
    stop_container,
)
from .settings import KernelSettings
from .stamp import project_root
from .sync import SyncRunner, default_runner
from .sync_view import has_async_methods, to_sync


class SyncContainer:
    """A blocking view of the container of one app. ``get(T)`` returns ``to_sync`` of the
    instance when it has async methods, else the instance. ``timeout`` limits each call in
    seconds; ``None`` takes the default of the runner. ``owns_runner`` lets ``close`` and
    ``stop`` stop the loop of the runner. A container never stops ``default_runner``: other
    containers of the process run on it."""

    def __init__(
        self,
        container: dishka.AsyncContainer,
        app: App,
        process: AppProcess | None,
        absent: Mapping[str, str],
        runner: SyncRunner,
        timeout: float | None = None,
        *,
        owns_runner: bool = False,
    ) -> None:
        self.container = container
        self.app = app
        self.process = process
        self._absent = absent
        self._runner = runner
        self._timeout = timeout
        self._owns_runner = owns_runner and runner is not default_runner

    def _check_absent(self, kind: Any) -> None:
        module = self._absent.get(_token(kind))
        if module is not None:
            raise LaunchwrightError(
                "kernel.module.not_in_app",
                f"module '{module}' is not in app '{self.app.name}'",
                context={"app": self.app.name, "module": module},
            )

    def _not_provided(self, kind: Any, error: NoFactoryError) -> LaunchwrightError:
        failure = LaunchwrightError(
            "kernel.module.not_in_app",
            f"no provider of app '{self.app.name}' gives type '{_token(kind)}'; add the"
            f" module that provides it to apps.{self.app.name}.modules",
            context={"app": self.app.name, "type": _token(kind)},
        )
        failure.__cause__ = error
        return failure

    def resolve(self, kind: Any) -> Any:
        """The instance of ``kind`` as the container gives it, with no sync view."""
        self._check_absent(kind)
        try:
            return self._runner.run(self.container.get(kind), timeout=self._timeout)
        except NoFactoryError as error:
            raise self._not_provided(kind, error) from error

    def get(self, kind: Any) -> Any:
        """Resolve ``kind``. Raises ``kernel.module.not_in_app`` for a type that only a module
        outside this app provides, or that no provider of this app gives. Inside a running
        event loop it raises ``kernel.sync.in_loop``: use ``aget``."""
        instance = self.resolve(kind)
        if not has_async_methods(instance):
            return instance
        return to_sync(instance, runner=self._runner, timeout=self._timeout)

    async def aget(self, kind: Any) -> Any:
        """Resolve ``kind`` from async code. Returns the instance itself, not a sync view.

        The container resolves on the loop of its runner. The errors are those of ``get``.
        """
        self._check_absent(kind)
        try:
            return await self._runner.arun(self.container.get(kind), timeout=self._timeout)
        except NoFactoryError as error:
            raise self._not_provided(kind, error) from error

    def _close_runner(self) -> None:
        if self._owns_runner:
            self._runner.close()

    def close(self) -> None:
        """Close the container, then stop the loop of a runner that the container owns."""
        try:
            self._runner.run(self.container.close(), timeout=self._timeout)
        finally:
            self._close_runner()

    def stop(self) -> None:
        """Drain the app (``stop_container``), close the container, then stop the loop of a
        runner that the container owns. The drain has its own limits (``kernel.lifecycle``),
        not the call limit."""
        try:
            self._runner.run(stop_container(self.container))
        finally:
            self._close_runner()

    def run_until_signal(self, signals: Sequence[signal.Signals] = STOP_SIGNALS) -> NoReturn:
        """Block until SIGTERM or SIGINT, then ``stop`` and exit, as the async
        ``run_until_signal``: 0 after the drain, 1 after a failed drain, ``EXIT_AGAIN`` after a
        second signal, which cancels the drain. Call it in the main thread."""
        log = self.resolve(logging.Logger)
        stopper = self._runner.run(_signal_stop(self.container, log), timeout=self._timeout)
        restore = stopper.install(signals, on_loop=False)
        waiting = asyncio.run_coroutine_threadsafe(stopper.wait(), stopper.loop)
        try:
            code = _await_in_steps(waiting)
        finally:
            restore()
            self._close_runner()
        raise SystemExit(code) from stopper.error

    def __enter__(self) -> SyncContainer:
        return self

    def __exit__(
        self,
        kind: type[BaseException] | None,
        error: BaseException | None,
        trace: TracebackType | None,
    ) -> None:
        self.close()


async def _signal_stop(container: dishka.AsyncContainer, log: logging.Logger) -> SignalStop:
    return SignalStop(lambda: stop_container(container), log)


def _await_in_steps(waiting: concurrent.futures.Future[int]) -> int:
    """The result of ``waiting``, with no call limit. The main thread wakes each second, so it
    runs a ``signal.signal`` handler also where a lock wait does not end on a signal (Windows)."""
    while not waiting.done():
        concurrent.futures.wait([waiting], timeout=1)
    return waiting.result()


def _absent_types(kept: Sequence[dishka.Provider], left: Sequence[Provider]) -> dict[str, str]:
    wired = {b.token for b in bindings(kept)}
    return {b.token: b.bound_by for b in bindings(left) if b.token not in wired}


def _eager_types(kept: Sequence[dishka.Provider], eager: Sequence[Any]) -> list[Any]:
    out: list[Any] = []
    for kind in [*eager, *(k for p in kept if isinstance(p, Provider) for k in p.eager)]:
        if kind not in out:
            out.append(kind)
    return out


def make_sync_container(
    app: str,
    providers: Sequence[dishka.Provider] = (),
    settings: Mapping[str, Any] | None = None,
    *,
    root: Path | None = None,
    env_file: str = ".env",
    environ: Mapping[str, str] | None = None,
    announce: bool = True,
    runner: SyncRunner | None = None,
    eager: Sequence[Any] = (),
) -> SyncContainer:
    """Build the container of ``app`` (``<app>`` or ``<app>.<process>``) for sync code.

    ``root`` is the project root, default the project root of the current folder. Only the
    providers of the modules that ``contracts/apps.json`` lists for the app, or for the process
    when it has ``modules``, are wired, with every module that one of them requires. Each of
    those modules needs a passed provider, else ``kernel.module.not_in_app``. At start the
    container resolves each type of ``eager`` and of ``Provider.eager`` of its providers: a
    failure raises its own error there. Section ``kernel.sync.timeoutSeconds`` limits each call
    of the container and of its sync views. The runner keeps its own default, so the shared
    runner of the process stays as it is. A passed ``runner`` belongs to the container:
    ``close`` and ``stop`` stop its loop. Without it the container runs on ``default_runner``
    and never stops it, so other containers of the process keep their loop.
    """
    base = root if root is not None else project_root(Path.cwd())
    chosen = app_providers(app, providers, base)
    container = make_container(
        chosen.kept,
        settings or {},
        app=app,
        env_file=env_file,
        environ=environ,
        root=base,
        announce=announce,
    )
    active = runner or default_runner
    timeout = active.run(container.get(KernelSettings)).sync.timeout_seconds
    absent = _absent_types(chosen.kept, chosen.left)
    built = SyncContainer(
        container,
        chosen.app,
        chosen.process,
        absent,
        active,
        timeout,
        owns_runner=runner is not None,
    )
    try:
        for kind in _eager_types(chosen.kept, eager):
            built.resolve(kind)
    except BaseException:
        active.run(container.close(), timeout=timeout)
        raise
    return built
