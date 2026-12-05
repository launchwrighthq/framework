"""``to_sync``: a blocking view of any async object."""

from __future__ import annotations

import inspect
from collections.abc import Awaitable, Callable
from types import TracebackType
from typing import Any, overload

from .sync import SyncRunner, default_runner

_OWN = frozenset(("target", "_runner", "_timeout"))


class Sync[T]:
    """A sync view of ``target``. A method that returns an awaitable blocks until it ends; a
    plain method and a non-callable attribute pass through. A returned async iterator or async
    context manager comes back as a view that works with ``for`` and ``with``.

    ``timeout`` limits each call in seconds; ``None`` takes the default of the runner.
    """

    def __init__(
        self, target: T, runner: SyncRunner | None = None, timeout: float | None = None
    ) -> None:
        self.target = target
        self._runner = runner or default_runner
        self._timeout = timeout

    def _run[R](self, awaitable: Awaitable[R]) -> R:
        # Private: ``__getattr__`` sees only missing names, so a public ``run`` here would hide a
        # coroutine method ``run`` of the target.
        return self._runner.run(awaitable, timeout=self._timeout)

    def __getattr__(self, name: str) -> Any:
        if name in _OWN:
            raise AttributeError(name)
        value = getattr(self.target, name)
        if not callable(value):
            return value
        return self._blocking(value)

    def _blocking(self, method: Callable[..., Any]) -> Callable[..., Any]:
        def call(*args: Any, **kwargs: Any) -> Any:
            return self._settle(method(*args, **kwargs))

        return call

    def _settle(self, value: Any) -> Any:
        if inspect.isawaitable(value):
            value = self._run(value)
        if isinstance(value, Sync) or not _is_stream(value):
            return value
        return self._view(value)

    def _view[V](self, value: V) -> Sync[V]:
        return Sync(value, self._runner, self._timeout)

    def __iter__(self) -> Sync[Any]:
        target: Any = self.target
        if hasattr(type(target), "__anext__"):
            return self
        if hasattr(type(target), "__aiter__"):
            return self._view(target.__aiter__())
        raise TypeError(f"{type(target).__name__} is not an async iterable")

    def __next__(self) -> Any:
        target: Any = self.target
        try:
            return self._run(target.__anext__())
        except StopAsyncIteration as e:
            raise StopIteration from e

    def __enter__(self) -> Any:
        """Enter the async context manager. The value it gives comes back as a view when it has
        async methods, so ``with to_sync(x).open() as sink: sink.write(b)`` blocks on ``write``."""
        target: Any = self.target
        if not hasattr(type(target), "__aenter__"):
            raise TypeError(f"{type(target).__name__} is not an async context manager")
        entered = self._run(target.__aenter__())
        if entered is target:
            return self
        if _is_stream(entered) or has_async_methods(entered):
            return self._view(entered)
        return entered

    def __exit__(
        self,
        kind: type[BaseException] | None,
        error: BaseException | None,
        trace: TracebackType | None,
    ) -> bool:
        target: Any = self.target
        return bool(self._run(target.__aexit__(kind, error, trace)))


def _is_stream(value: object) -> bool:
    kind = type(value)
    return any(hasattr(kind, name) for name in ("__aiter__", "__anext__", "__aenter__"))


def has_async_methods(value: object) -> bool:
    """Whether the class of ``value`` defines a coroutine or async generator function."""
    kind = type(value)
    for name in dir(kind):
        attr = inspect.getattr_static(kind, name, None)
        if isinstance(attr, staticmethod | classmethod):
            attr = attr.__func__
        if inspect.iscoroutinefunction(attr) or inspect.isasyncgenfunction(attr):
            return True
    return False


@overload
def to_sync[T](
    obj: Sync[T], *, timeout: float | None = None, runner: SyncRunner | None = None
) -> Sync[T]: ...


@overload
def to_sync[T](
    obj: T, *, timeout: float | None = None, runner: SyncRunner | None = None
) -> Sync[T]: ...


def to_sync(
    obj: Any, *, timeout: float | None = None, runner: SyncRunner | None = None
) -> Sync[Any]:
    """A blocking view of ``obj``. ``to_sync(to_sync(x))`` returns the first view, unless a new
    ``timeout`` or ``runner`` is given. ``to_sync(x).target`` is ``x``."""
    if isinstance(obj, Sync):
        if timeout is None and runner is None:
            return obj
        return Sync(obj.target, runner or obj._runner, timeout or obj._timeout)
    return Sync(obj, runner, timeout)
