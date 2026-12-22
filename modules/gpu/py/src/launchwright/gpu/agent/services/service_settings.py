"""The live settings of a service over its entry of the agent file.

The broker sends the settings in its answer to each beat. An entry with several services runs one
process for all of them, so it takes each value from its first service that has one.
"""

from __future__ import annotations

import logging
from collections.abc import Mapping
from typing import TYPE_CHECKING, Any

from ...broker.services.wire import MAX_COPIES, ServiceTuning

if TYPE_CHECKING:
    from .agent import ServiceSpec

log = logging.getLogger("launchwright.gpu.agent")

#: The field of the entry that each setting replaces.
FIELDS = {"copies": "replicas", "ready_seconds": "ready_seconds", "stall_seconds": "stall_seconds"}


def with_settings(entry: ServiceSpec, given: Mapping[str, ServiceTuning]) -> ServiceSpec:
    """``entry`` with the settings of its services. A count above ``MAX_COPIES`` becomes
    ``MAX_COPIES``, and a value that is not above 0 keeps the one of the file."""
    update: dict[str, Any] = {}
    for name, target in FIELDS.items():
        values = (getattr(given[s], name) for s in entry.names if s in given)
        value = next((v for v in values if v is not None and v > 0), None)
        if value is not None:
            update[target] = value
    copies = update.get("replicas", 1)
    if copies > MAX_COPIES:
        log.warning(
            "the copies of a service are above the most of one host",
            extra={"service": entry.replica_key, "copies": copies, "most": MAX_COPIES},
        )
        update["replicas"] = MAX_COPIES
    return entry.model_copy(update=update)
