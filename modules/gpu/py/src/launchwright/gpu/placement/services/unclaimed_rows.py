"""The host rows of before the environments: each environment claims its own ones.

A row belongs to the environment of its label. A label without an environment tells nothing, so
only the process that places the job table claims those rows. A row of another environment stays,
and it counts nowhere until its own control process claims it.
"""

from __future__ import annotations

from collections.abc import Iterable
from typing import TYPE_CHECKING

from ...fleet.services.own_rows import label_of_pool
from ...services.store import HostRecord, RowClaim
from .groups import allowed_cards
from .plan import FleetPlan

if TYPE_CHECKING:
    from ...fleet.services.fleet import Fleet


def row_claim(plan: FleetPlan, host: HostRecord, environment: str) -> RowClaim:
    """What the row becomes. A pool with one card type gives the card. A row of a pool that left
    the plan counts in the group ``default``."""
    pool = plan.pools.get(host.pool)
    if pool is None:
        return RowClaim(environment)
    cards = allowed_cards(plan, pool) or ()
    card = cards[0] if len(cards) == 1 else None
    return RowClaim(environment, pool.group, card, plan.shape_of(pool).gpus)


def own_rows(
    rows: Iterable[HostRecord], own_prefix: str, bare_prefix: str, *, places_jobs: bool
) -> list[HostRecord]:
    """The rows with an own label, and with ``places_jobs`` those with a label of no environment."""
    named = () if own_prefix == bare_prefix else (own_prefix,)
    prefixes = (*named, bare_prefix) if places_jobs else named
    return [h for h in rows if any(label_of_pool(h.label, p, h.pool) for p in prefixes)]


async def claim_unclaimed(fleet: Fleet, *, places_jobs: bool) -> int:
    """Claim the own rows without an environment. Return the count of the rows that stay."""
    environment = fleet.store.environment
    if environment is None:
        return 0
    rows = await fleet.store.unclaimed()
    settings = fleet.settings
    own = own_rows(rows, settings.own_prefix, settings.label_prefix, places_jobs=places_jobs)
    if own:
        await fleet.store.claim_rows({h.id: row_claim(fleet.plan, h, environment) for h in own})
    return len(rows) - len(own)
