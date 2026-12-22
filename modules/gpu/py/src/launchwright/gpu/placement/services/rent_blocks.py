"""Why a pool cannot rent now, before any call to a supplier.

A pool is blocked when each machine that it could rent breaks a limit. The planner then plans no
rent, and the state names the limit.
"""

from __future__ import annotations

from collections.abc import Collection, Iterable, Iterator, Sequence
from dataclasses import dataclass
from typing import Literal

from launchwright.kernel import LaunchwrightError

from ...budget.services.limits import (
    OTHER_CARD,
    Candidate,
    LimitRefusal,
    LimitSet,
    Usage,
    refuse,
)
from ...services.errors import GROUP_NO_CARDS, limit_error
from .groups import allowed_cards
from .plan import FleetPlan, Pool

BlockReason = Literal["hold", "stop", "limit", "share", "no_card"]
#: Any offer costs at least this much, so a limit with no money left refuses it.
LEAST_PRICE = 1


@dataclass(frozen=True)
class RentBlock:
    """``refusal`` is None when no card type is left for the pool."""

    pool: str
    reason: BlockReason
    text: str
    refusal: LimitRefusal | None = None

    def error(self) -> LaunchwrightError:
        if self.refusal is not None:
            return limit_error(self.refusal)
        return LaunchwrightError(GROUP_NO_CARDS, self.text, context={"pool": self.pool})


def refusal_reason(refusal: LimitRefusal) -> BlockReason:
    if refusal.mode == "stop":
        return "stop"
    if refusal.mode == "hold":
        return "hold"
    return "share" if refusal.kind == "share" else "limit"


def _cards(plan: FleetPlan, supplier: str, allowed: Iterable[str] | None) -> Iterator[str]:
    """The card types that the pool can get at ``supplier``."""
    names = plan.cards if allowed is None else allowed
    yield from (name for name in names if plan.cards[name].names.get(supplier))
    if allowed is None:
        yield OTHER_CARD


def rent_block(
    plan: FleetPlan,
    pool: Pool,
    limits: LimitSet,
    usage: Usage,
    suppliers: Sequence[str],
    owned: Collection[str],
) -> RentBlock | None:
    """The first reason that stops every rent of ``pool``, or None when a machine can start."""
    if pool.mode != "run":
        text = f"pool {pool.name} is on {pool.mode}"
        refusal = LimitRefusal("pool", pool.name, "mode", text, mode=pool.mode)
        return RentBlock(pool.name, pool.mode, text, refusal)
    allowed = allowed_cards(plan, pool)
    if allowed == ():
        text = f"group {pool.group} leaves no card type to pool {pool.name}"
        return RentBlock(pool.name, "no_card", text)
    shape = plan.shape_of(pool)
    first: LimitRefusal | None = None
    for supplier in suppliers:
        for card in _cards(plan, supplier, allowed):
            candidate = Candidate(
                pool.group,
                card,
                supplier,
                shape.gpus,
                LEAST_PRICE,
                shape.currency,
                owned=supplier in owned,
            )
            found = refuse(limits, usage, candidate)
            if found is None:
                return None
            first = first or found
    if first is None:
        return None
    return RentBlock(pool.name, refusal_reason(first), first.text, first)
