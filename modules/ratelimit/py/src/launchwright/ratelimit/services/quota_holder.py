"""The quota hook of ``queue`` effects: ``quota_holder`` gives an ``EffectQuota``.

The TS twin is ``services/quota-holder.mts``.
"""

from __future__ import annotations

import logging
from collections.abc import Sequence
from typing import Any, Protocol

from launchwright.kernel import EventBus, EventDef
from launchwright.ratelimit.services import quota
from launchwright.ratelimit.services.events import (
    QUOTA_COMMITTED,
    QUOTA_REFUNDED,
    QUOTA_RELEASED,
    QUOTA_RESERVED,
)
from launchwright.ratelimit.services.quota import QuotaAnswer, QuotaHeld
from launchwright.ratelimit.services.quota_plan import QuotaInput, QuotaItem, Quotas
from sqlalchemy.ext.asyncio import AsyncEngine


class EffectQuota(Protocol):
    """``ctx.effect`` reserves before ``submitted`` with the effect id as ``owner``.

    It commits at ``confirmed`` and releases at ``failed``. The TS sweep keeps a hold whose owner
    effect is ``submitted`` or ``uncertain``.
    """

    async def reserve(self, items: Sequence[QuotaInput], owner: str) -> QuotaAnswer: ...

    async def commit(self, id: str) -> None: ...

    async def release(self, id: str) -> None: ...


class QuotaHolder:
    """Runs each operation in its own transaction on ``engine``. ``events`` gets the events of
    ``services/events.py`` after each operation that changed a window commits. An event that
    fails then goes to ``logger``, and the operation still gives its result."""

    def __init__(
        self,
        engine: AsyncEngine,
        quotas: Quotas,
        *,
        events: EventBus | None = None,
        logger: logging.Logger | None = None,
    ) -> None:
        self.engine = engine
        self.quotas = quotas
        self.events = events
        self._logger = logger or logging.getLogger("launchwright.ratelimit")

    async def reserve(self, items: Sequence[QuotaInput], owner: str) -> QuotaAnswer:
        async with self.engine.begin() as conn:
            answer = await quota.reserve(conn, self.quotas, items, owner=owner)
        if isinstance(answer, QuotaHeld):
            held = [QuotaItem.of(i) for i in items]
            listed = [{"policy": i.policy, "subject": i.subject, "cost": i.cost} for i in held]
            payload = {"reservationId": answer.id, "owner": owner, "items": listed}
            await self._emit(QUOTA_RESERVED, payload, answer.id)
        return answer

    async def commit(self, id: str) -> None:
        async with self.engine.begin() as conn:
            moved = await quota.commit(conn, self.quotas, id)
        if moved:
            await self._emit(QUOTA_COMMITTED, {"reservationId": id}, id)

    async def release(self, id: str) -> None:
        async with self.engine.begin() as conn:
            moved = await quota.release(conn, self.quotas, id)
        if moved:
            await self._emit(QUOTA_RELEASED, {"reservationId": id}, id)

    async def refund(self, id: str, *, cost: int | None = None) -> bool:
        """Gives a committed reservation back, as ``quota.refund``, in its own transaction. Two
        calls with a ``cost`` are two refunds: use ``quota.refund`` to join the transaction that
        records the reason."""
        async with self.engine.begin() as conn:
            back = await quota.refund_cost(conn, self.quotas, id, cost=cost)
        if back > 0:
            await self._emit(QUOTA_REFUNDED, {"reservationId": id, "cost": back}, id)
        return back > 0

    async def _emit(
        self, event: EventDef[dict[str, Any]], payload: dict[str, Any], reservation: str
    ) -> None:
        if self.events is None:
            return
        try:
            await self.events.emit(event, payload)
        except Exception as error:
            # The change committed, so a raise here would hide the result from the caller.
            self._logger.error(
                "ratelimit.quota.event: event %s of reservation %s failed",
                event.name,
                reservation,
                exc_info=error,
            )


def quota_holder(
    engine: AsyncEngine,
    quotas: Quotas,
    *,
    events: EventBus | None = None,
    logger: logging.Logger | None = None,
) -> EffectQuota:
    """The ``EffectQuota`` that ``queue`` takes as its quota hook."""
    return QuotaHolder(engine, quotas, events=events, logger=logger)
