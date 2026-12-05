import uuid
from datetime import UTC, datetime, timedelta

from launchwright.kernel import uuid7

AT = datetime(2026, 11, 21, 12, 30, 45, 123000, tzinfo=UTC)


def test_uuid7_sets_version_7_and_the_rfc_variant() -> None:
    parsed = uuid.UUID(uuid7(AT))
    assert parsed.version == 7
    assert parsed.variant == uuid.RFC_4122


def test_uuid7_puts_the_unix_milliseconds_in_the_first_48_bits() -> None:
    parsed = uuid.UUID(uuid7(AT))
    assert parsed.int >> 80 == int(AT.timestamp() * 1000)


def test_uuid7_sorts_an_id_of_a_later_millisecond_after_an_earlier_one() -> None:
    earlier = uuid7(AT)
    later = uuid7(AT + timedelta(milliseconds=1))
    assert earlier < later


def test_uuid7_gives_two_different_ids_in_one_millisecond() -> None:
    assert uuid7(AT) != uuid7(AT)


def test_uuid7_without_a_time_gives_a_version_7_id() -> None:
    assert uuid.UUID(uuid7()).version == 7
