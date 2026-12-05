"""The operator controls on the job table: cancel, pause, unpause, kind pauses and
replay. TS twin: ``services/controls.mts``. Each statement is the TS statement, so a TS console and
a Python worker change a job the same way. ``{t}`` is the job table and ``{p}`` the pause table.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import datetime
from typing import Literal

from launchwright.kernel import LaunchwrightError

type CancelOutcome = Literal["cancelled", "requested"]
"""A job that was not running is ``cancelled``; a running one gets a cancel request."""


@dataclass(frozen=True)
class KindPause:
    """A kind pause of table ``queue.pauses``."""

    pattern: str
    actor_id: str
    reason: str
    created_at: datetime


_PATTERN = re.compile(r"^[a-z0-9_.*]{1,200}$")

CANCEL = (
    "UPDATE {t} SET"
    " state = CASE WHEN state = 'running' THEN state ELSE 'cancelled' END,"
    " cancel_requested_at = CASE WHEN state = 'running'"
    " THEN coalesce(cancel_requested_at, now()) ELSE cancel_requested_at END,"
    " paused_from = CASE WHEN state = 'running' THEN paused_from ELSE NULL END,"
    " lease_owner = CASE WHEN state = 'running' THEN lease_owner ELSE NULL END,"
    " lease_until = CASE WHEN state = 'running' THEN lease_until ELSE NULL END,"
    " updated_at = now()"
    " WHERE id = %(id)s AND state IN ('queued', 'running', 'failed', 'waiting', 'paused')"
    " RETURNING id, kind, state, generation, payload, notify"
)

PAUSE = (
    "UPDATE {t} SET paused_from = state, state = 'paused', updated_at = now()"
    " WHERE id = %(id)s AND state IN ('queued', 'failed', 'waiting')"
    " RETURNING id, kind, state, generation, payload"
)

UNPAUSE = (
    "UPDATE {t} SET state = paused_from,"
    " run_at = CASE WHEN paused_from = 'queued' THEN now() ELSE run_at END,"
    " lease_owner = CASE WHEN paused_from = 'waiting' THEN lease_owner ELSE NULL END,"
    " lease_until = CASE WHEN paused_from = 'waiting' THEN lease_until ELSE NULL END,"
    " generation = CASE WHEN paused_from IN ('queued', 'failed')"
    " THEN generation + 1 ELSE generation END,"
    " paused_from = NULL, updated_at = now()"
    " WHERE id = %(id)s AND state = 'paused' AND paused_from IN ('queued', 'failed', 'waiting')"
    " RETURNING id, kind, state, generation, payload"
)

REPLAY = (
    "UPDATE {t} SET state = 'queued', attempts = 0, lease_losses = 0, last_error = NULL,"
    " run_at = now(), generation = generation + 1, updated_at = now()"
    " WHERE id = %(id)s AND state = 'dead' RETURNING id, kind, state, generation, payload"
)

PAUSE_KIND = (
    "INSERT INTO {p} (pattern, actor_id, reason) VALUES (%(pattern)s, %(actor)s, %(reason)s)"
    " ON CONFLICT (pattern) DO UPDATE SET actor_id = excluded.actor_id, reason = excluded.reason"
)

UNPAUSE_KIND = "DELETE FROM {p} WHERE pattern = %(pattern)s RETURNING pattern"

KIND_PAUSES = "SELECT pattern, actor_id, reason, created_at FROM {p} ORDER BY created_at"


def state_error(job_id: str, action: str, why: str) -> LaunchwrightError:
    """The error of a control on a job in a state that the control does not take."""
    return LaunchwrightError(
        "queue.job.state",
        f"cannot {action} job {job_id}: {why}",
        context={"id": job_id, "action": action},
    )


def check_pattern(pattern: str) -> str:
    """Raise ``queue.pause.pattern`` for a pattern that is not a job kind with ``*`` parts."""
    if not _PATTERN.match(pattern):
        raise LaunchwrightError(
            "queue.pause.pattern",
            f'kind pattern "{pattern}" is invalid; use a job kind in which * matches any text,'
            " for example tenant.*",
            context={"pattern": pattern},
        )
    return pattern
