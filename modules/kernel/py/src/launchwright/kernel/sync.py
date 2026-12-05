"""Sync calls into async code: one event loop per process on a daemon thread.

The loop lives as long as the runner, so a client that a driver opens on the first call
(``httpx.AsyncClient``, a database pool) stays usable on the next call.
"""

from __future__ import annotations

import asyncio
import concurrent.futures
import inspect
import os
import threading
from collections.abc import Awaitable

from .errors import LaunchwrightError


class SyncRunner:
    """Runs awaitables on one event loop that a daemon thread owns. The thread starts on the
    first ``run``. ``close`` stops the loop; a later ``run`` starts a new one.

    ``timeout`` is the default limit of each call in seconds, ``None`` for no limit. The runner
    records its process id: in a child after ``os.fork`` the first ``run`` starts a new loop.
    """

    def __init__(self, name: str = "launchwright-sync", *, timeout: float | None = None) -> None:
        self._name = name
        self.timeout = timeout
        self._lock = threading.Lock()
        self._pid = os.getpid()
        self._loop: asyncio.AbstractEventLoop | None = None
        self._thread: threading.Thread | None = None

    def _ensure(self) -> asyncio.AbstractEventLoop:
        if self._pid != os.getpid():
            # The loop thread of the parent does not exist in this child, and a parent thread
            # that the fork did not copy can hold the lock.
            self._lock = threading.Lock()
            self._pid = os.getpid()
            self._loop = self._thread = None
        with self._lock:
            if self._loop is None:
                loop = asyncio.new_event_loop()
                thread = threading.Thread(target=loop.run_forever, name=self._name, daemon=True)
                thread.start()
                self._loop, self._thread = loop, thread
            return self._loop

    def run[T](self, awaitable: Awaitable[T], *, timeout: float | None = None) -> T:
        """Run ``awaitable`` on the loop thread and return its result or raise its error.

        Raise ``kernel.sync.in_loop`` when the caller runs inside an event loop: a blocking call
        there stops every other task of that loop. Await the async method instead.
        Raise ``kernel.sync.timeout`` and cancel the coroutine when it runs longer than
        ``timeout``, else longer than the default of the runner.
        """
        if asyncio.events._get_running_loop() is not None:
            if inspect.iscoroutine(awaitable):
                awaitable.close()
            raise LaunchwrightError(
                "kernel.sync.in_loop",
                "a blocking call was made inside a running event loop; await the call instead",
            )
        loop = self._ensure()
        future = asyncio.run_coroutine_threadsafe(_as_coroutine(awaitable), loop)
        limit = timeout if timeout is not None else self.timeout
        done, _ = concurrent.futures.wait([future], timeout=limit)
        if not done and future.cancel():
            raise LaunchwrightError(
                "kernel.sync.timeout",
                f"the call did not end in {limit} s and was cancelled",
                context={"timeoutSeconds": limit},
            )
        return future.result()

    async def arun[T](self, awaitable: Awaitable[T], *, timeout: float | None = None) -> T:
        """Await ``awaitable`` on the loop thread from inside another event loop.

        The limit and ``kernel.sync.timeout`` are those of ``run``.
        """
        loop = self._ensure()
        future = asyncio.run_coroutine_threadsafe(_as_coroutine(awaitable), loop)
        limit = timeout if timeout is not None else self.timeout
        try:
            return await asyncio.wait_for(asyncio.wrap_future(future), limit)
        except TimeoutError as error:
            future.cancel()
            raise LaunchwrightError(
                "kernel.sync.timeout",
                f"the call did not end in {limit} s and was cancelled",
                context={"timeoutSeconds": limit},
            ) from error

    def close(self) -> None:
        """Cancel the pending tasks, wait for them, then stop the loop and join its thread."""
        with self._lock:
            loop, thread = self._loop, self._thread
            self._loop = self._thread = None
        if loop is None or thread is None or self._pid != os.getpid():
            return
        drain = asyncio.run_coroutine_threadsafe(_cancel_pending(), loop)
        concurrent.futures.wait([drain], timeout=self.timeout)
        loop.call_soon_threadsafe(loop.stop)
        thread.join()
        loop.close()


async def _as_coroutine[T](awaitable: Awaitable[T]) -> T:
    return await awaitable


async def _cancel_pending() -> None:
    tasks = [t for t in asyncio.all_tasks() if t is not asyncio.current_task()]
    for task in tasks:
        task.cancel()
    await asyncio.gather(*tasks, return_exceptions=True)
    await asyncio.get_running_loop().shutdown_asyncgens()


default_runner = SyncRunner()


def run_sync[T](awaitable: Awaitable[T], *, timeout: float | None = None) -> T:
    """Run ``awaitable`` on the shared loop thread of the process and return its result."""
    return default_runner.run(awaitable, timeout=timeout)
