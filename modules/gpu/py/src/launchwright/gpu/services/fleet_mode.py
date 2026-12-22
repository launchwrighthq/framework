"""The mode of the fleet as an operator sets it: ``run``, ``hold`` or ``stop`` as a live setting.

The write guard of the console runs in TypeScript, so this file checks the name itself.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any

from launchwright.kernel import LaunchwrightError

from ..budget.services.limits import Level, Mode
from .live import ConfigLive, LiveSource

#: The table of the state that holds the names of a level.
_TABLES: Mapping[Level, str] = {"group": "groups", "card": "cards", "supplier": "suppliers"}


@dataclass(frozen=True)
class ModeTarget:
    """What a mode applies to. The environment needs no name."""

    level: Level = "environment"
    name: str = ""

    @property
    def key(self) -> str:
        if self.level == "environment":
            return "gpu.limit.mode"
        return f"gpu.{self.level}.{self.name}.mode"


def known_names(state: Mapping[str, Any], level: Level) -> list[str]:
    """The names of ``level`` in a fleet state."""
    return [row if isinstance(row, str) else row["name"] for row in state[_TABLES[level]]]


def check_name(state: Mapping[str, Any], level: Level, name: str) -> None:
    """Refuse a name that the plan of ``state`` does not hold, with ``gpu.<level>.unknown``."""
    names = known_names(state, level)
    if name not in names:
        raise LaunchwrightError(
            f"gpu.{level}.unknown",
            f"the plan of {state['environment'] or 'this fleet'} has no {level} {name}: "
            f"use one of {', '.join(names) or 'none'}",
            context={"level": level, "name": name, "known": names},
        )


async def set_mode(
    live: LiveSource | None,
    state: Mapping[str, Any],
    target: ModeTarget,
    mode: Mode,
    *,
    actor: str,
    reason: str,
) -> None:
    """Save ``mode`` for ``target`` in the environment of ``live``. The next pass uses it."""
    if target.level != "environment":
        check_name(state, target.level, target.name)
    if not isinstance(live, ConfigLive):
        raise LaunchwrightError(
            "gpu.live.off",
            "this fleet reads no live settings, so no mode can be saved: use the sql store, a "
            "config section and the extra launchwright-gpu[config], or change the file",
            context={"key": target.key},
        )
    await live.save(target.key, mode, actor, reason)
