"""Card types: the match of an offer to a card, and the offer filter of a pool at one supplier.

Suppliers name one card differently, and one name can cover two cards. A card therefore matches an
offer by its name at the supplier and, when the offer reports it, by its VRAM.
"""

from __future__ import annotations

import math
from collections.abc import Mapping
from itertools import combinations
from typing import TYPE_CHECKING

from pydantic import Field

from ...budget.services.limits import OTHER_CARD
from ...fleet.drivers.gpu_provider.contract import Offer, Shape
from .groups import Count, LimitValues, Name, allowed_cards

if TYPE_CHECKING:
    from .plan import FleetPlan, Pool

#: The share of the VRAM of a card that an offer may differ: a 24 GB card can report 23 GB.
VRAM_MARGIN = 0.1


class CardType(LimitValues):
    """``[cards.<name>]``. ``max_price_minor`` is per GPU hour. ``names`` holds the names of the
    card at each supplier, by driver name."""

    name: Name
    vram_gb: float = Field(gt=0, le=2000)
    max_price_minor: Count
    names: dict[str, tuple[str, ...]] = Field(min_length=1)

    def holds(self, vram_gb: float) -> bool:
        """True when a machine that reports ``vram_gb`` can have this card."""
        return abs(vram_gb - self.vram_gb) <= self.vram_gb * VRAM_MARGIN


def vram_floor(card: CardType) -> int:
    """The least VRAM in whole GB that an offer of ``card`` reports."""
    return max(1, math.floor(card.vram_gb * (1 - VRAM_MARGIN)))


def check_cards(cards: Mapping[str, CardType]) -> None:
    """Refuse two cards that one offer can match: one supplier name, and VRAM ranges that meet."""
    for first, second in combinations(cards.values(), 2):
        low, high = sorted((first, second), key=lambda card: card.vram_gb)
        if low.vram_gb * (1 + VRAM_MARGIN) < high.vram_gb * (1 - VRAM_MARGIN):
            continue
        for supplier, names in first.names.items():
            shared = sorted(set(names) & set(second.names.get(supplier, ())))
            if shared:
                raise ValueError(
                    f"cards {first.name} and {second.name} both match {shared[0]!r} at {supplier}"
                )


def card_of(cards: Mapping[str, CardType], supplier: str, offer: Offer) -> str:
    """The card type of ``offer``, or ``other``. An offer with no VRAM whose name fits two cards
    is ``other``, because nothing tells them apart."""
    found = [
        card.name
        for card in cards.values()
        if offer.gpu_name in card.names.get(supplier, ())
        and (offer.vram_gb is None or card.holds(offer.vram_gb))
    ]
    return found[0] if len(found) == 1 else OTHER_CARD


def offer_shape(plan: FleetPlan, pool: Pool, supplier: str) -> Shape:
    """The offer filter of ``pool`` at ``supplier``, from a resolved plan.

    A pool with no card list gives its shape as it is. With no allowed card at the supplier, the
    price cap is 0, and ``allows`` refuses an offer that costs nothing."""
    shape = plan.shape_of(pool)
    allowed = allowed_cards(plan, pool)
    if allowed is None:
        return shape
    names: dict[str, None] = {}
    cards: list[CardType] = []
    for card in (plan.cards[name] for name in allowed):
        sold = [
            name
            for name in card.names.get(supplier, ())
            if not shape.gpu_names or name in shape.gpu_names
        ]
        if sold:
            names.update(dict.fromkeys(sold))
            cards.append(card)
    top = max((card.max_price_minor for card in cards), default=0) * shape.gpus
    floor = min((vram_floor(card) for card in cards), default=shape.vram_gb)
    return shape.model_copy(
        update={
            "gpu_names": tuple(names),
            "max_price_minor": min(shape.max_price_minor, top),
            "vram_gb": max(shape.vram_gb, floor),
        }
    )


def allows(plan: FleetPlan, pool: Pool, supplier: str, offer: Offer) -> str | None:
    """The card type of ``offer`` when a machine of ``pool`` may have it, else None. A pool with
    no card list takes every card, and a known card keeps its price limit."""
    shape = plan.shape_of(pool)
    name = card_of(plan.cards, supplier, offer)
    card = plan.cards.get(name)
    if card is not None and offer.price_minor > card.max_price_minor * shape.gpus:
        return None
    allowed = allowed_cards(plan, pool)
    if allowed is None:
        return name
    if name not in allowed or (shape.gpu_names and offer.gpu_name not in shape.gpu_names):
        return None
    return name
