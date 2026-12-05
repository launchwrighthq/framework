import uuid
from datetime import UTC

import pytest
from launchwright.db import json_default, unix_seconds, utc_now, uuid4, uuidv7
from launchwright.db.services import runtime


class FixedClock:
    def timestamp(self) -> float:
        return 1_700_000_000.25


def test_gives_the_seconds_of_the_clock_as_a_float(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(runtime, "_CLOCK", FixedClock())
    value = unix_seconds()
    assert isinstance(value, float)
    assert value == 1_700_000_000.25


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
