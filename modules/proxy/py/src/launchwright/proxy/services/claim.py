"""The claim filter of an assignment: which listed exits a holder may claim. The rule is that of
the TS ``defaultClaimFilter``. ``ProxyModuleProvider`` provides it under ``ClaimFilter``; a project
provider after it in the list provides its own."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Protocol

from launchwright.proxy.services.rank import Candidate
from launchwright.proxy.services.routes import TaskRoute


@dataclass(frozen=True)
class ClaimContext:
    route: TaskRoute
    holder: str
    subject: str | None
    now: datetime


class ClaimFilter(Protocol):
    """True when the holder may claim the listed exit of ``candidate``. The ranking then picks
    among the exits that pass. A minted session of a gateway profile never reaches the filter."""

    def __call__(self, candidate: Candidate, ctx: ClaimContext, /) -> bool: ...


def default_claim_filter(candidate: Candidate, ctx: ClaimContext) -> bool:
    """An exit below ``max_per_exit`` live assignments of the task passes. Without
    ``max_per_exit``, every exit passes."""
    cap = ctx.route.max_per_exit
    return cap is None or candidate.load < cap
