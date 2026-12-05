import uuid
from datetime import UTC

from launchwright.db import json_default, utc_now, uuid4, uuidv7


def test_gives_a_version_7_uuid_whose_time_part_sorts_by_millisecond() -> None:
    first = uuid.UUID(uuidv7())
    assert first.version == 7
    assert first.variant == uuid.RFC_4122
    assert first.int >> 80 <= uuid.UUID(uuidv7()).int >> 80


def test_gives_the_time_now_with_the_utc_zone() -> None:
    assert utc_now().tzinfo is UTC


def test_gives_a_new_version_4_uuid_as_text_on_each_call() -> None:
    first, second = uuid4(), uuid4()
    assert isinstance(first, str)
    assert uuid.UUID(first).version == 4
    assert first != second


def test_gives_each_call_its_own_copy_of_a_json_literal() -> None:
    source: dict[str, list[str]] = {"tags": ["a"]}
    make = json_default(source)
    source["tags"].append("late")
    first = make()
    first["tags"].append("b")
    assert make() == {"tags": ["a"]}
    assert make() is not make()
