"""The offers that a pool may rent, in rent order.

``listed`` asks each supplier only when the one before gave no host. ``price`` asks all of them
first, and skips a supplier whose ``offers`` call fails. An offer on a machine in quarantine, or
with a card that the pool may not have, is never given. ``tried`` names each one that is left out.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import AsyncIterator, Mapping, Sequence
from dataclasses import dataclass

from launchwright.kernel import LaunchwrightError

from ...placement.services.cards import allows, offer_shape
from ...placement.services.groups import allowed_cards
from ...placement.services.plan import FleetPlan, Pool
from ...placement.services.quarantine import Quarantine
from ..drivers.gpu_provider.contract import Offer, Shape
from .manager import GpuFleetManager

log = logging.getLogger("launchwright.gpu.fleet")

#: The end of a ``tried`` entry for an offer on a machine in quarantine.
QUARANTINED = " quarantined"

type Held = Mapping[tuple[str, str], Quarantine]


@dataclass(frozen=True)
class PoolOffer:
    """One offer with its card type. ``shape`` is the filter of the pool at ``supplier``."""

    supplier: str
    shape: Shape
    offer: Offer
    card: str

    @property
    def name(self) -> str:
        return f"{self.supplier}:{self.offer.offer_id}"


def rank_offers(found: Sequence[PoolOffer], currency: str) -> list[PoolOffer]:
    """The offers cheapest first. An offer in another currency comes after every offer in
    ``currency``. A tie keeps the order of ``found``."""
    return sorted(found, key=lambda o: (o.offer.currency != currency, o.offer.price_minor))


class PoolOffers:
    """The offers of one rent. ``held`` maps the machines in quarantine."""

    def __init__(
        self,
        manager: GpuFleetManager,
        plan: FleetPlan,
        pool: Pool,
        suppliers: Sequence[str],
        held: Held,
        tried: list[str],
    ) -> None:
        self.manager = manager
        self.plan = plan
        self.pool = pool
        self.suppliers = suppliers
        self.held = held
        self.tried = tried

    async def _of(self, supplier: str) -> list[PoolOffer]:
        shape = offer_shape(self.plan, self.pool, supplier)
        if allowed_cards(self.plan, self.pool) is not None and not shape.gpu_names:
            self.tried.append(f"{supplier}:no card")
            return []
        offers = await asyncio.to_thread(self.manager.driver(supplier).offers, shape)
        if not offers:
            self.tried.append(f"{supplier}:no offer")
        kept: list[PoolOffer] = []
        for offer in offers:
            card = allows(self.plan, self.pool, supplier, offer)
            if offer.machine is not None and (supplier, offer.machine) in self.held:
                self.tried.append(f"{supplier}:{offer.offer_id}{QUARANTINED}")
            elif card is None:
                self.tried.append(f"{supplier}:{offer.offer_id} card {offer.gpu_name}")
            else:
                kept.append(PoolOffer(supplier, shape, offer, card))
        return kept

    async def in_order(self) -> AsyncIterator[PoolOffer]:
        shape = self.plan.shape_of(self.pool)
        if shape.order == "listed":
            for supplier in self.suppliers:
                for found in await self._of(supplier):
                    yield found
            return
        every: list[PoolOffer] = []
        for supplier in self.suppliers:
            try:
                every.extend(await self._of(supplier))
            except LaunchwrightError as error:
                log.warning(
                    "supplier offers failed; price order skips it",
                    extra={"provider": supplier, "code": error.code},
                )
                self.tried.append(f"{supplier}:{error.code}")
        for found in rank_offers(every, shape.currency):
            yield found

    def warn_skipped(self) -> None:
        skipped = sum(1 for entry in self.tried if entry.endswith(QUARANTINED))
        if skipped:
            log.warning(
                "rent skipped offers on machines in quarantine",
                extra={"pool": self.pool.name, "skipped": skipped},
            )
