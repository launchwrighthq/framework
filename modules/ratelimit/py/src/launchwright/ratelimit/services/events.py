"""The events of ``ratelimit``. ``QuotaHolder`` emits each one through the kernel ``EventBus`` after
the change of a quota window commits. The TS ``Quotas`` emits the same names with the same payload
keys, so the keys are camelCase. ``contracts/events/ratelimit.json`` lists them."""

from __future__ import annotations

from typing import Any

from launchwright.kernel import EventDef, define_event

QUOTA_RESERVED: EventDef[dict[str, Any]] = define_event("ratelimit.quota_reserved")
"""Payload ``{reservationId, owner, items}``; each item is ``{policy, subject, cost}``."""
QUOTA_COMMITTED: EventDef[dict[str, Any]] = define_event("ratelimit.quota_committed")
"""Payload ``{reservationId}``."""
QUOTA_RELEASED: EventDef[dict[str, Any]] = define_event("ratelimit.quota_released")
"""Payload ``{reservationId}``."""
QUOTA_REFUNDED: EventDef[dict[str, Any]] = define_event("ratelimit.quota_refunded")
"""Payload ``{reservationId, cost}``; ``cost`` is the most that went back to one window."""
