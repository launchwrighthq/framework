"""The values in force of one fleet: the plan and the limits of the file, under the live settings.

The holder keeps the file values and resolves them again at each ``refresh``, so a live value that
a person removes gives the value of the file back.
"""

from __future__ import annotations

from collections.abc import Collection, Mapping
from typing import Any

from ...budget.services.limits import Limit
from ...services.live import LiveSource
from ...settings import LimitSettings
from .plan import FleetPlan
from .resolve import FileLimits, Resolved, file_limits, resolve


def environment_file_limits(settings: LimitSettings | None, budget: Limit) -> FileLimits:
    """The environment level of the file: the ``limit`` section, else the limit of the budget. The
    daily limit always comes from the budget."""
    if settings is not None:
        return file_limits(settings, budget.daily)
    mode = None if budget.mode == "run" else budget.mode
    return FileLimits(mode=mode, daily=budget.daily, max_gpus=budget.max_gpus)


class EffectiveValues:
    """``plan`` is the plan of the file and never an effective one. Before the first live read, the
    values of the file hold."""

    def __init__(
        self,
        plan: FleetPlan,
        settings: LimitSettings | None = None,
        live: LiveSource | None = None,
        suppliers: Collection[str] = (),
    ) -> None:
        self.plan = plan
        self.settings = settings
        self.live = live
        self.suppliers = tuple(suppliers)
        self._values: Mapping[str, Any] = {}

    async def read(self) -> None:
        """Read the live values. A source that never answered raises, and the caller rents
        nothing."""
        if self.live is not None:
            self._values = await self.live.values()

    def resolve(self, environment: Limit) -> Resolved:
        """The values in force, with ``environment`` as the environment limit of the file."""
        file = environment_file_limits(self.settings, environment)
        return resolve(self.plan, file, self._values, suppliers=self.suppliers)
