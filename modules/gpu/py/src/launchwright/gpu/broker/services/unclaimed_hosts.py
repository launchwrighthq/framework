"""A host from before the environments that calls the broker before the control process claims it.

The upgrade can start the broker first. Without this claim, each running host gets 401 until the
first pass of the control process, so its calls expire and its results are lost. The rules are
those of the control process (``placement/services/unclaimed_rows.py``).
"""

from __future__ import annotations

import logging
from typing import TYPE_CHECKING

from ...services.store import FleetStore, HostRecord

if TYPE_CHECKING:
    from ...placement.services.plan import FleetPlan

log = logging.getLogger("launchwright.gpu.broker")


async def claim_host(
    store: FleetStore,
    host: HostRecord,
    plan: FleetPlan | None,
    *,
    label_prefix: str,
    jobs_table: str | None,
) -> HostRecord | None:
    """Claim the row of ``host`` for the environment of ``store``, and return it. None: the label
    names another environment, or it names none and another environment places ``jobs_table``.
    Without a plan the group and the GPUs are unknown, so the control process claims the row."""
    # The placement package imports the broker wire through the agent, so these imports wait.
    from ...placement.services.resolve import FileLimits, resolve
    from ...placement.services.unclaimed_rows import own_rows, row_claim

    environment = store.environment
    if environment is None or plan is None:
        return None
    owner = None if jobs_table is None else await store.jobs_owner(jobs_table)
    own_prefix = f"{label_prefix}{environment}-"
    places_jobs = owner in (None, environment)
    if not own_rows([host], own_prefix, label_prefix, places_jobs=places_jobs):
        return None
    effective = resolve(plan, FileLimits(), {}).plan
    await store.claim_rows({host.id: row_claim(effective, host, environment)})
    log.info("the broker claimed a host with no environment", extra={"host": host.id})
    return await store.get_host(host.id)
