"""The quota hook of ``queue`` effects: ``quota_holder`` gives an ``EffectQuota``.

The TS twin is ``services/quota-holder.mts``.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Protocol

from launchwright.ratelimit.services import quota
from launchwright.ratelimit.services.quota import QuotaAnswer
from launchwright.ratelimit.services.quota_plan import QuotaInput, Quotas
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
    """Runs each operation in its own transaction on ``engine``."""

    def __init__(self, engine: AsyncEngine, quotas: Quotas) -> None:
        self.engine = engine
        self.quotas = quotas

    async def reserve(self, items: Sequence[QuotaInput], owner: str) -> QuotaAnswer:
        async with self.engine.begin() as conn:
            return await quota.reserve(conn, self.quotas, items, owner=owner)

    async def commit(self, id: str) -> None:
        async with self.engine.begin() as conn:
            await quota.commit(conn, self.quotas, id)

    async def release(self, id: str) -> None:
        async with self.engine.begin() as conn:
            await quota.release(conn, self.quotas, id)


def quota_holder(engine: AsyncEngine, quotas: Quotas) -> EffectQuota:
    """The ``EffectQuota`` that ``queue`` takes as its quota hook."""
    return QuotaHolder(engine, quotas)
