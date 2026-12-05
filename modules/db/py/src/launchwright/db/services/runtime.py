"""The runtime defaults of the snapshot (``runtimeDefault``), as ``tables.py`` names them.

SQLAlchemy calls a column default with no clock, so both read the system clock.
"""

from __future__ import annotations

from datetime import datetime

from launchwright.kernel import SystemClock, uuid7

_CLOCK = SystemClock()

uuidv7 = uuid7
"""The ``uuidv7`` runtime default: a UUID version 7 as text, as ``col.id()`` gives in TS."""


def utc_now() -> datetime:
    """The time now in UTC, with its time zone: the ``now`` runtime default."""
    return _CLOCK.now()
