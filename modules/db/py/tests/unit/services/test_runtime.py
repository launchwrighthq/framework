import uuid
from datetime import UTC

from launchwright.db import utc_now, uuidv7


def test_gives_a_version_7_uuid_whose_time_part_sorts_by_millisecond() -> None:
    first = uuid.UUID(uuidv7())
    assert first.version == 7
    assert first.variant == uuid.RFC_4122
    assert first.int >> 80 <= uuid.UUID(uuidv7()).int >> 80


def test_gives_the_time_now_with_the_utc_zone() -> None:
    assert utc_now().tzinfo is UTC
