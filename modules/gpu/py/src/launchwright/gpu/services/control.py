"""The control loop of ``lw-fleet control``: one placement pass, then ``Fleet.reap``,
``reap_silent`` and ``reap_slow``, every ``placement.intervalSeconds``, until ``stop``.

Only the holder of the placement owner lease reaps, so two control processes of one environment
never release a host twice. With a rent mark path, the loop writes that file while the store holds
a live host of its environment from a provider outside ``budget.owned``, and removes it when none
remains and on exit. ``lw dev`` reads the file: the sleep lock holds, and the drain sends no
SIGKILL to a process that rents.

After a gap (``grace.py``), a pass inside the grace applies no ``Release`` and no ``Drain`` and
runs no reaper. A limit still stops hosts, and rents still run.
"""

from __future__ import annotations

import asyncio
import logging
import time
from collections.abc import Callable, Collection, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path

from launchwright.kernel import LaunchwrightError
from sqlalchemy.exc import SQLAlchemyError

from ..placement.services.runner import Applied, PlacementRunner
from ..settings import GpuSettings
from ..watchdog.services.watchdog import reap_silent, reap_slow
from .grace import ResumeGrace
from .store import HostRecord

log = logging.getLogger("launchwright.gpu.control")


@dataclass(frozen=True)
class ControlPass:
    """One pass. ``owner`` is False when another runner holds the lease: the pass did nothing."""

    applied: Sequence[Applied] = ()
    reaped: Sequence[str] = ()
    silent: Sequence[HostRecord] = ()
    owner: bool = True
    renting: bool = False
    errors: Sequence[LaunchwrightError] = field(default_factory=tuple)
    #: The end of the grace that held the releases and the reapers of this pass, or None.
    grace_until: datetime | None = None
    #: The hosts released because they were not ready at their ready deadline.
    slow: Sequence[HostRecord] = ()


class RentMark:
    """The rent mark file. ``update`` writes it while a rented host lives, else removes it."""

    def __init__(self, path: Path, owned: Collection[str]) -> None:
        self.path = path
        self.owned = frozenset(owned)

    def renting(self, hosts: Sequence[HostRecord]) -> list[HostRecord]:
        return [h for h in hosts if h.live and h.provider not in self.owned]

    def update(self, hosts: Sequence[HostRecord]) -> bool:
        rented = self.renting(hosts)
        if rented:
            self._write("".join(f"{h.id} {h.provider}\n" for h in rented))
        else:
            self.clear()
        return bool(rented)

    def _write(self, text: str) -> None:
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            self.path.write_text(text, encoding="utf-8")
        except OSError as error:
            raise LaunchwrightError(
                "gpu.control.rent_mark",
                f"cannot write the rent mark {self.path}",
                context={"path": str(self.path)},
            ) from error

    def clear(self) -> None:
        try:
            self.path.unlink(missing_ok=True)
        except OSError as error:
            raise LaunchwrightError(
                "gpu.control.rent_mark",
                f"cannot remove the rent mark {self.path}",
                context={"path": str(self.path)},
            ) from error


def _pass_error(error: LaunchwrightError | SQLAlchemyError) -> LaunchwrightError:
    if isinstance(error, LaunchwrightError):
        return error
    failure = LaunchwrightError(
        "gpu.control.database",
        "the fleet database did not answer; the next pass tries again",
        context={"error": type(error).__name__},
    )
    failure.__cause__ = error
    return failure


class FleetControl:
    """The control loop over the placement runner of a container."""

    def __init__(
        self,
        runner: PlacementRunner,
        settings: GpuSettings,
        *,
        rent_mark: Path | None = None,
        monotonic: Callable[[], float] = time.monotonic,
    ) -> None:
        self.runner = runner
        self.settings = settings
        self.mark = None if rent_mark is None else RentMark(rent_mark, settings.budget.owned)
        placement = settings.placement
        self.grace = ResumeGrace(placement.resume_grace_seconds, placement.gap, monotonic)

    def hold_until(self, at: datetime) -> None:
        """Hold releases, drains and reapers until ``at``, for example after a broker start."""
        self.grace.hold_until(at)

    async def _grace(self) -> datetime | None:
        """The end of the grace that holds this pass. The first pass reads the newest beat."""
        newest = None
        if self.grace.first and self.grace.grace_seconds > 0:
            beats = [h.last_beat_at for h in await self.runner.fleet.own_hosts() if h.last_beat_at]
            newest = max(beats, default=None)
        return self.grace.check(self.runner.clock(), newest)

    async def _reap(self) -> tuple[list[str], list[HostRecord], list[HostRecord]]:
        fleet = self.runner.fleet
        reaped = await fleet.reap()
        watchdog = self.settings.watchdog
        silent = await reap_silent(
            fleet,
            deadline_seconds=watchdog.deadline_seconds,
            boot_grace_seconds=watchdog.boot_grace_seconds,
        )
        slow = await reap_slow(fleet, deadline_seconds=watchdog.ready_deadline_seconds)
        return reaped, silent, slow

    async def run_pass(self) -> ControlPass:
        """One pass. An error of a step goes in ``errors``, and the next step runs. A database
        that does not answer ends the step only, so the loop goes on."""
        errors: list[LaunchwrightError] = []
        applied: list[Applied] = []
        reaped: list[str] = []
        silent: list[HostRecord] = []
        slow: list[HostRecord] = []
        until: datetime | None = None
        try:
            until = await self._grace()
            applied = await self.runner.run_once(hold=until is not None)
            errors += self.runner.problems
        except (LaunchwrightError, SQLAlchemyError) as error:
            errors.append(_pass_error(error))
        owner = self.runner.owner is not False
        if owner and until is None:
            try:
                reaped, silent, slow = await self._reap()
            except (LaunchwrightError, SQLAlchemyError) as error:
                errors.append(_pass_error(error))
        renting = False
        if self.mark is not None:
            try:
                renting = self.mark.update(await self.runner.fleet.own_hosts())
            except (LaunchwrightError, SQLAlchemyError) as error:
                errors.append(_pass_error(error))
        for failed in errors:
            log.warning(
                "gpu.control.pass_failed", extra={"code": failed.code, "context": failed.context}
            )
        return ControlPass(applied, reaped, silent, owner, renting, tuple(errors), until, slow)

    async def run(self, stop: asyncio.Event, report: Callable[[ControlPass], None]) -> int:
        """Run passes until ``stop``. A stop during a pass ends that pass first. Return the
        number of passes. The rent mark goes on exit."""
        passes = 0
        try:
            while not stop.is_set():
                report(await self.run_pass())
                passes += 1
                try:
                    await asyncio.wait_for(
                        stop.wait(), timeout=self.settings.placement.interval_seconds
                    )
                except TimeoutError:
                    continue
        finally:
            if self.mark is not None:
                self.mark.clear()
        return passes
