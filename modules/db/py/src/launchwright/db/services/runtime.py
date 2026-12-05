"""The runtime defaults of the snapshot (``runtimeDefault``), as ``tables.py`` names them.

SQLAlchemy calls a column default with no clock, so ``uuidv7``, ``utc_now`` and ``unix_seconds``
read the system clock.
"""

from __future__ import annotations

import copy
import uuid
from collections.abc import Callable
from datetime import datetime
from typing import Any

from launchwright.kernel import SystemClock, uuid7

_CLOCK = SystemClock()

uuidv7 = uuid7
"""The ``uuidv7`` runtime default: a UUID version 7 as text, as ``col.id()`` gives in TS."""


def utc_now() -> datetime:
    """The time now in UTC, with its time zone: the ``now`` runtime default."""
    return _CLOCK.now()


def uuid4() -> str:
    """A random UUID version 4 as text: the ``uuid4`` runtime default."""
    return str(uuid.uuid4())


def unix_seconds() -> float:
    """Seconds since the Unix epoch, with a fraction: the ``unixSeconds`` runtime default."""
    return _CLOCK.timestamp()


def json_default(value: Any) -> Callable[[], Any]:
    """A default function that gives a deep copy of the JSON literal ``value`` on each call.

    SQLAlchemy keeps one default per column for the whole process, so each row needs its own copy.
    """
    literal = copy.deepcopy(value)

    def make() -> Any:
        return copy.deepcopy(literal)

    return make
