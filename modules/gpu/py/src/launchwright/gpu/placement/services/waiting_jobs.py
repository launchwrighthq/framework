"""The waiting jobs of a group at a limit: with ``queued = "fail"``, they end with the limit.

The state of the pass decides with the rules that also refuse a submit, so a job never waits where
a new one is refused. A job that a live machine can still take stays.
"""

from __future__ import annotations

import logging
from collections.abc import Callable

from launchwright.queue import QueueDriver

from ...services.affinity import group_affinity
from ...services.errors import LIMIT_REACHED
from ...services.fleet_state import StateView
from .plan import FleetPlan, Pool

log = logging.getLogger("launchwright.gpu.placement")

BATCH = 50
#: The most jobs that one pass ends per group and kind of claim. The next pass takes the rest.
MOST = 1000
LEASE_MS = 60_000


class WaitingJobs:
    """Ends the waiting jobs of the blocked groups through ``queue``. ``keeps`` is true for a pool
    that can still start a machine at a limit, such as one of an owned provider."""

    def __init__(self, queue: QueueDriver, keeps: Callable[[Pool], bool]) -> None:
        self.queue = queue
        self.keeps = keeps

    async def fail(self, plan: FleetPlan, view: StateView) -> int:
        """End the jobs of each blocked group. Return their count."""
        own_only = [pool.name for pool in plan.pools.values() if pool.own_jobs_only]
        failed = 0
        for group in dict.fromkeys(pool.group for pool in plan.pools.values()):
            text = view.group_blocked(group)
            pools = [pool for pool in plan.pools.values() if pool.group == group]
            if text is None or view.queued(group) != "fail" or any(map(self.keeps, pools)):
                continue
            services = dict.fromkeys(service for pool in pools for service in pool.services)
            grouped = [s for s in services if not view.serves(s, group, own_jobs_only=own_only)]
            plain = [
                service
                for service in services
                if (first := plan.pool_of_service(service)) is not None
                and first.group == group
                and not view.serves(service, own_jobs_only=own_only)
            ]
            error = f"{LIMIT_REACHED}: {text}"
            count = await self._end(grouped, error, group_affinity(group))
            count += await self._end(plain, error, None)
            if count:
                log.warning("gpu.limit.jobs_failed", extra={"group": group, "jobs": count})
            failed += count
        return failed

    async def _end(self, kinds: list[str], error: str, affinity: str | None) -> int:
        """End the due jobs of ``kinds`` with ``affinity``, or those with no affinity."""
        # A claim with no kind takes the jobs of every kind.
        if not kinds:
            return 0
        owner, ended = "gpu-limit", 0
        while ended < MOST:
            jobs = await self.queue.claim(
                kinds,
                owner,
                LEASE_MS,
                BATCH,
                affinity=affinity,
                only_affinity=affinity is not None,
            )
            for job in jobs:
                await self.queue.fail(job.id, error, None, owner)
            ended += len(jobs)
            if len(jobs) < BATCH:
                break
        return ended
