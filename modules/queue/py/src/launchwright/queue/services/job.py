"""Job definitions and the retry rules of contracts/jobs/states.json."""

from __future__ import annotations

import inspect
import random
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any

from launchwright.kernel import LaunchwrightError
from pydantic import BaseModel, ValidationError

from ..drivers.queue.contract import LeaseLossPolicy, is_job_kind


@dataclass(frozen=True)
class Backoff:
    """The retry delay: ``min(max_ms, base_ms * 2^(attempts - 1)) * random(0.5, 1.0)``."""

    base_ms: int = 5_000
    max_ms: int = 3_600_000


DEFAULT_BACKOFF = Backoff()
DEFAULT_MAX_ATTEMPTS = 5


def backoff_ms(
    attempts: int, backoff: Backoff = DEFAULT_BACKOFF, rand: Callable[[], float] = random.random
) -> int:
    """The retry delay after attempt ``attempts``, the same formula as TS ``backoffMs``."""
    exp: int = min(backoff.max_ms, backoff.base_ms * 2 ** max(0, attempts - 1))
    return round(exp * (0.5 + 0.5 * rand()))


class PermanentJobError(LaunchwrightError):
    """A handler raises it when a retry cannot help. The job goes to ``dead`` at once."""

    def __init__(self, message: str, *, context: dict[str, Any] | None = None) -> None:
        super().__init__("queue.job.permanent", message, context=context)


class WaitFor(LaunchwrightError):
    """A handler raises it to give up the lease until ``event`` happens, for example while a GPU
    call runs. The job goes to ``waiting``; the attempt does not count. ``resume(event)`` makes
    it due again, and ``until`` (when given) ends the wait without the event. The handler runs
    again from its start, so it reads the state that the event left."""

    def __init__(
        self, event: str, until: datetime | None = None, *, after_ms: int | None = None
    ) -> None:
        super().__init__(
            "queue.job.waiting", f"the job waits for event '{event}'", context={"event": event}
        )
        self.event = event
        self.until = until
        self.after_ms = after_ms
        """With no ``until``: the worker ends the wait ``after_ms`` from its clock's now."""

    @classmethod
    def after(cls, event: str, after_ms: int) -> WaitFor:
        """Wait for ``event``, at most ``after_ms`` milliseconds."""
        return cls(event, after_ms=max(0, after_ms))

    def end(self, now: datetime) -> datetime | None:
        """The end of the wait, from ``until`` or ``after_ms``."""
        if self.until is None and self.after_ms is not None:
            return now + timedelta(milliseconds=self.after_ms)
        return self.until


type Handler = Callable[[Any, Any], Any]
"""``(payload, ctx)``. The async worker runs an ``async def`` handler, the ``SyncWorker`` a
``def`` handler. The return value is the job result, a JSON value of 64 KB at most."""


@dataclass(frozen=True)
class JobDef:
    """A job kind: its payload model, retry rules and handler.

    With ``payload`` set, the handler gets a model instance. Without it, the handler gets the dict.
    """

    kind: str
    handle: Handler
    payload: type[BaseModel] | None = None
    max_attempts: int = DEFAULT_MAX_ATTEMPTS
    backoff: Backoff | None = None
    """None: the worker default, else the contract default."""
    needs: tuple[str, ...] = ()
    on_lease_loss: str = "retry"
    """``retry``, ``hold`` or ``fail``."""
    max_lease_losses: int = 3

    @property
    def lease_loss(self) -> LeaseLossPolicy:
        """The lease loss policy of the kind, for ``sweep``."""
        return LeaseLossPolicy(self.on_lease_loss, self.max_lease_losses)

    @property
    def is_async(self) -> bool:
        """True for an ``async def`` handler."""
        return inspect.iscoroutinefunction(self.handle)

    def __post_init__(self) -> None:
        LeaseLossPolicy(self.on_lease_loss, self.max_lease_losses)
        if not is_job_kind(self.kind):
            raise LaunchwrightError(
                "queue.job.kind",
                f"job kind '{self.kind}' is invalid; use dotted snake case, for example mail.send",
                context={"kind": self.kind},
            )
        if self.max_attempts < 1:
            raise LaunchwrightError(
                "queue.job.invalid",
                f"max_attempts of job '{self.kind}' must be 1 or more",
                context={"kind": self.kind},
            )

    def parse(self, payload: dict[str, Any]) -> Any:
        """Validate the payload. Raise ``queue.payload.invalid``, which is not retried."""
        if self.payload is None:
            return payload
        try:
            return self.payload.model_validate(payload)
        except ValidationError as error:
            raise LaunchwrightError(
                "queue.payload.invalid",
                f"the payload of job '{self.kind}' fails its schema:"
                f" {error.error_count()} error(s)",
                context={"kind": self.kind},
            ) from error


def job(
    kind: str,
    *,
    payload: type[BaseModel] | None = None,
    max_attempts: int = DEFAULT_MAX_ATTEMPTS,
    backoff: Backoff | None = None,
    needs: tuple[str, ...] = (),
    on_lease_loss: str = "retry",
    max_lease_losses: int = 3,
) -> Callable[[Handler], JobDef]:
    """Decorate a handler ``(payload, ctx)`` to make a ``JobDef``: an ``async def`` for the
    async ``Worker``, a ``def`` for the ``SyncWorker``."""

    def wrap(handle: Handler) -> JobDef:
        return JobDef(
            kind, handle, payload, max_attempts, backoff, needs, on_lease_loss, max_lease_losses
        )

    return wrap


def lease_policies(jobs: Iterable[JobDef]) -> dict[str, LeaseLossPolicy]:
    """The lease loss policy of each kind, for ``sweep``."""
    return {j.kind: j.lease_loss for j in jobs}


def is_permanent(error: BaseException) -> bool:
    """True for an error that must not be retried."""
    return isinstance(error, PermanentJobError) or (
        isinstance(error, LaunchwrightError) and error.code == "queue.payload.invalid"
    )
