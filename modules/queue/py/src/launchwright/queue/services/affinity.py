"""The affinity of a worker: the job affinities that it claims besides the jobs with none."""

from __future__ import annotations

import logging
from collections.abc import Callable, Collection
from typing import Any, Protocol

from launchwright.kernel import LaunchwrightError

from ..drivers.queue.contract import ClaimAffinity, check_affinity, error_text

type AffinityValue = str | Collection[str]
"""One value or a set of values. None claims only the jobs with no affinity."""

type Affinity = AffinityValue | Callable[[], AffinityValue | None]
"""A value, or a function that the worker calls before each claim. The function must not do
I/O: read the set from a cache."""

#: The most values in one affinity set.
MAX_AFFINITIES = 1000


def _invalid(message: str, **context: Any) -> LaunchwrightError:
    return LaunchwrightError("queue.worker.affinity", message, context=context)


def claim_affinity(value: object) -> ClaimAffinity | None:
    """The claim argument of ``value``: a ``str`` is one value, a collection a sorted list.
    Raise ``queue.worker.affinity`` for a value that is empty, longer than 200 characters or
    not a string, and for a set of more than 1000 values."""
    if value is None:
        return None
    if isinstance(value, str):
        return _checked(value)
    if not isinstance(value, Collection):
        raise _invalid(f"a worker affinity of type {type(value).__name__} is not a string or a set")
    if len(value) > MAX_AFFINITIES:
        raise _invalid(
            f"a worker affinity set holds {len(value)} values; the limit is {MAX_AFFINITIES}",
            count=len(value),
        )
    return sorted({_checked(one) for one in value})


def _checked(value: object) -> str:
    if not isinstance(value, str):
        raise _invalid(f"a worker affinity value of type {type(value).__name__} is not a string")
    try:
        check_affinity(value)
    except LaunchwrightError as error:
        raise _invalid(error.message, length=len(value)) from error
    return value


class WorkerAffinity:
    """The affinity of one worker. A value is checked once, at construction. A function is
    called and checked by ``current`` before each claim."""

    def __init__(self, affinity: Affinity | None) -> None:
        self._call = affinity if callable(affinity) else None
        self._fixed = None if callable(affinity) else claim_affinity(affinity)

    def current(self) -> ClaimAffinity | None:
        """The claim argument now. Raise the error of the function, or
        ``queue.worker.affinity`` for a bad result."""
        if self._call is None:
            return self._fixed
        return claim_affinity(self._call())

    def resolve(self, log: logging.Logger) -> tuple[bool, ClaimAffinity | None]:
        """``(True, current())``, or ``(False, None)`` after an error of ``current``, which is
        logged as ``queue.worker.hook_failed``: the worker then skips that claim."""
        try:
            return True, self.current()
        except Exception as error:  # noqa: BLE001 - a hook error must not stop the worker
            log.error("queue.worker.hook_failed hook=affinity: %s", error_text(error))
            return False, None


class ClaimingWorker(Protocol):
    """The facts of a worker that one claim reads."""

    lanes: Any
    jobs: Any
    owner: str
    lease_ms: int
    poll_ms: int
    routes: Any


def wait_claim(
    wait_job: Callable[..., Any], worker: ClaimingWorker, affinity: ClaimAffinity | None
) -> Any:
    """Call ``wait_job`` of a queue driver with the claim of ``worker``: its lanes, job names,
    owner, lease, poll wait in seconds, affinity and routes. A sync driver gives the claimed job,
    an async one a coroutine of it."""
    return wait_job(
        worker.lanes,
        list(worker.jobs),
        worker.owner,
        worker.lease_ms,
        worker.poll_ms / 1000,
        affinity=affinity,
        routes=worker.routes,
    )
