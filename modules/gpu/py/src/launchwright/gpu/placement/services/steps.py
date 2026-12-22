"""The steps of a placement pass and how the runner applies one of them to the fleet."""

from __future__ import annotations

import logging
from collections.abc import Collection, Mapping
from dataclasses import dataclass, field
from typing import TYPE_CHECKING

from launchwright.kernel import LaunchwrightError

from ...services.errors import JOBS_OWNED
from .copies import CopyHosts, Load, Unload
from .lease import JobsHold
from .limit_stops import host_steps
from .reconcile import Action, Drain, Release, Rent, Resume, Stop, StopAll, with_use
from .suppress import SUPPRESSED, Suppression

if TYPE_CHECKING:
    from ...fleet.services.fleet import Fleet

log = logging.getLogger("launchwright.gpu.placement")

type Step = Action | Load | Unload
"""One step of a pass: a fleet action, or a copy load or unload."""


@dataclass(frozen=True)
class Applied:
    """The result of one step. ``hosts`` are the host ids it rented, released, loaded or
    unloaded, also when a later part of the step failed."""

    action: Step
    hosts: tuple[str, ...] = ()
    error: str | None = None
    detail: dict[str, object] = field(default_factory=dict)
    message: str | None = field(default=None, compare=False)

    @property
    def ok(self) -> bool:
        return self.error is None


def failed(step: Step, error: LaunchwrightError, hosts: Collection[str] = ()) -> Applied:
    return Applied(step, tuple(hosts), error.code, dict(error.context), error.message)


def jobs_owned(hold: JobsHold) -> LaunchwrightError:
    """The error of an environment whose jobs another environment places."""
    return LaunchwrightError(
        JOBS_OWNED,
        f"environment {hold.owner} places the job table {hold.table}; this environment rents "
        "nothing until that one ends",
        context={"owner": hold.owner, "table": hold.table},
    )


def _suppressed(held: Suppression) -> LaunchwrightError:
    until = held.until.isoformat()
    return LaunchwrightError(
        SUPPRESSED,
        f"pool {held.pool} failed {held.failures} rents in a row; no rent until {until}",
        context={"pool": held.pool, "failures": held.failures, "until": until},
    )


class StepApplier:
    """Applies one step. The runner puts the suppressions, the jobs lease and the hosts in use of
    the pass in it."""

    def __init__(self, fleet: Fleet, copies: CopyHosts | None) -> None:
        self.fleet = fleet
        self.copies = copies
        self.suppressed: Mapping[str, Suppression] = {}
        self.jobs = JobsHold()
        self.used: frozenset[str] = frozenset()

    async def apply(self, step: Step) -> Applied:
        fleet = self.fleet
        if isinstance(step, Load | Unload):
            return await self._copy(step)
        if isinstance(step, Rent):
            return await self._rent(step)
        if isinstance(step, Release):
            if step.at is not None:
                # A host with ``stop_at`` claims nothing more, so this row shows its last claim.
                host = await fleet.store.update_host(step.host_id, stop_at=step.at)
                if host.at_work:
                    return Applied(step)
            return Applied(step, ((await fleet.release(step.host_id, step.reason)).id,))
        if isinstance(step, Drain):
            return Applied(step, ((await fleet.drain(step.host_id)).id,))
        if isinstance(step, Stop):
            log.warning("gpu.limit.stop", extra={"host": step.host_id, "reason": step.reason})
            await fleet.store.update_host(step.host_id, stop_at=step.at)
            return Applied(step, (step.host_id,))
        if isinstance(step, Resume):
            await fleet.store.update_host(step.host_id, stop_at=None)
            return Applied(step, (step.host_id,))
        if isinstance(step, StopAll):
            return await self._stop_all(step)
        raise LaunchwrightError("gpu.placement.action", f"unknown action {step!r}")

    async def _copy(self, step: Load | Unload) -> Applied:
        if self.copies is None:
            raise LaunchwrightError(
                "gpu.placement.action", f"a copy step needs CopyHosts: {step!r}"
            )
        move = self.copies.load if isinstance(step, Load) else self.copies.unload
        await move(step.host_id, step.service)
        return Applied(step, (step.host_id,))

    async def _rent(self, step: Rent) -> Applied:
        """Rent one host at a time, so a failure keeps the ids of the hosts before it."""
        if self.jobs.owner is not None:
            raise jobs_owned(self.jobs)
        held = self.suppressed.get(step.pool)
        if held is not None:
            raise _suppressed(held)
        rented: list[str] = []
        for _ in range(step.count):
            try:
                rented += [host.id for host in await self.fleet.rent(step.pool)]
            except LaunchwrightError as error:
                if not rented:
                    raise
                return failed(step, error, rented)
        return Applied(step, tuple(rented))

    async def _stop_all(self, step: StopAll) -> Applied:
        """Release each free host that counts under the limits, and give each busy one its grace.
        A release that fails does not stop the others."""
        log.error("GPU fleet stop", extra={"reason": step.reason})
        fleet = self.fleet
        hosts = [h for h in await fleet.planned_hosts() if h.provider not in fleet.owned]
        steps = host_steps(
            with_use(hosts, self.used),
            {host.id: step.reason for host in hosts},
            fleet.resolved.limits,
            fleet.clock(),
        )
        released: list[str] = []
        first: LaunchwrightError | None = None
        for each in steps:
            try:
                done = await self.apply(each)
            except LaunchwrightError as error:
                first = first or error
                if error.code == "gpu.fleet.destroy_cap":
                    break
                continue
            if isinstance(each, Release):
                released += done.hosts
        return Applied(step, tuple(released)) if first is None else failed(step, first, released)
