"""The values of each pass: the plan, the daily cap and the broker URL from a ``PassSource``.

``GpuModuleProvider`` binds ``PassSourceBinding()``, with no source, so the values of the
container hold. A project provider after it binds ``PassSourceBinding(MySource(...))``, which
reads the database, so every replica of the control process sees the same values.
``PlacementRunner.run_once`` reads the source first. A value that is not None replaces the plan of
the file, the daily cap of the file or the broker URL of the host env until the next read. A live
setting still wins over it. ``demand`` holds for one pass only, and it changes no setting.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Protocol

from launchwright.kernel import LaunchwrightError

from ...budget.services.budget import Budget
from .plan import FleetPlan
from .reconcile import PoolDemand

if TYPE_CHECKING:
    from ...fleet.services.fleet import Fleet


@dataclass(frozen=True)
class PassValues:
    """The values of one pass. None keeps the value in force."""

    plan: FleetPlan | None = None
    #: The daily cap per currency in minor units, as ``budget.daily``.
    daily: Mapping[str, int] | None = None
    broker_url: str | None = None
    #: What the project needs from each pool now, by pool name.
    demand: Mapping[str, PoolDemand] = field(default_factory=dict)


class PassSource(Protocol):
    async def values(self) -> PassValues: ...


@dataclass(frozen=True)
class PassSourceBinding:
    """The ``PassSource`` of the placement runner, or None for the values of the container."""

    source: PassSource | None = None


async def read_values(source: PassSource) -> PassValues:
    """The values of ``source``. An error that is not a ``LaunchwrightError`` becomes
    ``gpu.placement.pass_source`` with its type."""
    try:
        return await source.values()
    except LaunchwrightError:
        raise
    except Exception as error:
        raise LaunchwrightError(
            "gpu.placement.pass_source",
            "the pass source failed; the last values stay",
            context={"error": type(error).__name__},
        ) from error


def apply_values(values: PassValues, fleet: Fleet, budget: Budget | None) -> None:
    """Put ``values`` in force on ``fleet`` and ``budget``."""
    if values.plan is not None:
        fleet.plan = values.plan
    if values.daily is not None:
        for target in {id(b): b for b in (budget, fleet.budget) if b is not None}.values():
            target.caps = dict(values.daily)
    if values.broker_url is not None:
        fleet.settings = fleet.settings.model_copy(update={"broker_url": values.broker_url})
