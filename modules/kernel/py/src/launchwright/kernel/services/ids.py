"""Time-ordered ids."""

from __future__ import annotations

import os
import uuid
from datetime import datetime

from ..clock import SystemClock

_CLOCK = SystemClock()


def uuid7(at: datetime | None = None) -> str:
    """A UUID version 7 as text, as ``col.id()`` gives on the TS side: 48 bits of Unix time in
    milliseconds, then random bits. Ids of later milliseconds sort after earlier ones.

    ``at`` gives the time part. Without it, the time part is now.
    """
    seconds = at.timestamp() if at is not None else _CLOCK.timestamp()
    raw = bytearray(int(seconds * 1000).to_bytes(6, "big") + os.urandom(10))
    raw[6] = (raw[6] & 0x0F) | 0x70
    raw[8] = (raw[8] & 0x3F) | 0x80
    return str(uuid.UUID(bytes=bytes(raw)))
