"""Machine quarantine: the fleet rents no offer on a machine whose hosts failed before they served.

A strike is one failure of a physical machine: a host on it ended before it was ready, because it
never beat, because the provider reported it dead, or because it was not ready at its ready
deadline. The open strikes of a machine in a window give its quarantine, longer with each strike.

The functions read no store and no clock, so every control replica computes the same answer.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import datetime, timedelta

from ...services.store import HostRecord, StrikeRecord
from .suppress import NO_BEAT, PROVIDER_DEAD, SLOW_START

#: The ``reason`` of a strike that an operator wrote.
OPERATOR = "operator"
#: The ``reason`` of a strike by the ``release_reason`` of its host.
STRIKE_REASONS: Mapping[str, str] = {
    NO_BEAT: "no beat",
    PROVIDER_DEAD: "provider dead",
    SLOW_START: "slow start",
}


@dataclass(frozen=True)
class QuarantineRules:
    """Only the strikes of the last ``window_seconds`` count. ``steps`` are the seconds of
    quarantine for 1, 2 and more strikes: the last step serves every higher count and an
    operator strike. No steps: no quarantine."""

    window_seconds: float = 2_592_000.0
    steps: tuple[float, ...] = (86_400.0, 604_800.0, 2_592_000.0)


@dataclass(frozen=True)
class Quarantine:
    """One machine that rents nothing until ``until``. ``owner`` and ``reason`` are those of its
    newest strike."""

    provider: str
    machine: str
    owner: str | None
    strikes: int
    reason: str
    until: datetime


def strike_reason(host: HostRecord) -> str | None:
    """The reason of the strike that a host gives its machine at its end, or None for no strike.

    ``host`` holds its ``release_reason``. A host that names no machine or that was ready gives
    no strike."""
    if not host.provider_machine or host.ready_at is not None:
        return None
    return STRIKE_REASONS.get(host.release_reason or "")


def _end(rows: list[StrikeRecord], steps: tuple[float, ...]) -> datetime:
    """The end of the quarantine that the open strikes of one machine give, newest last."""
    step = steps[min(len(rows), len(steps)) - 1]
    ends = [rows[-1].at + timedelta(seconds=step)]
    ends += [s.at + timedelta(seconds=steps[-1]) for s in rows if s.reason == OPERATOR]
    return max(ends)


def quarantined(
    strikes: Iterable[StrikeRecord], now: datetime, rules: QuarantineRules
) -> Mapping[tuple[str, str], Quarantine]:
    """The machines in quarantine at ``now``, by ``(provider, machine)``."""
    if not rules.steps:
        return {}
    since = now - timedelta(seconds=rules.window_seconds)
    by_machine: dict[tuple[str, str], list[StrikeRecord]] = {}
    for strike in sorted(strikes, key=lambda s: (s.at, s.id)):
        if strike.cleared_at is None and strike.at >= since:
            by_machine.setdefault((strike.provider, strike.machine), []).append(strike)
    found: dict[tuple[str, str], Quarantine] = {}
    for key, rows in by_machine.items():
        until = _end(rows, rules.steps)
        if now < until:
            newest = rows[-1]
            found[key] = Quarantine(*key, newest.owner, len(rows), newest.reason, until)
    return found
