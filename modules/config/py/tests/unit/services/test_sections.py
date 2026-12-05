"""The TS section schemas in Python."""

import json
from pathlib import Path

import pytest
from launchwright.config import (
    ConfigSettings,
    check_section,
    load_section_schemas,
    section_drift,
    strict_drift,
)
from launchwright.kernel import LaunchwrightError, SectionModel
from pydantic import BaseModel, ConfigDict
from pydantic.alias_generators import to_camel

SECTION = {
    "type": "object",
    "properties": {
        "channel": {"type": "string", "pattern": "^[a-z_][a-z0-9_]*$", "default": "lw_config"},
        "refreshMs": {"type": "integer", "minimum": 0, "default": 30000},
        "pythonKeys": {"type": "array", "items": {"type": "string"}, "default": []},
    },
    "additionalProperties": False,
}


class Narrow(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    channel: str = "lw_config"
    refresh_ms: int = 30000


class Drifted(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    channel: str = "config"
    refresh_seconds: float = 30


def test_finds_no_drift_in_a_model_that_reads_a_part_of_the_section() -> None:
    assert section_drift(SECTION, Narrow) == []


def test_names_a_python_only_key_and_a_different_default() -> None:
    assert section_drift(SECTION, Drifted) == [
        'channel: the default is "config" in Python and "lw_config" in TS',
        "refreshSeconds: Python reads it and the TS section has no such key",
    ]


def test_names_the_python_only_keys_of_the_config_settings() -> None:
    names = [line.split(":", 1)[0] for line in section_drift(SECTION, ConfigSettings)]
    assert "machineId" in names
    assert "refreshMs" not in names


class StrictNarrow(SectionModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)
    ts_keys = frozenset({"pythonKeys", "gone"})

    channel: str = "lw_config"


def test_names_a_ts_key_that_a_strict_model_refuses_and_a_stale_ts_key() -> None:
    assert strict_drift(SECTION, StrictNarrow) == [
        "gone: in ts_keys, and the TS section has no such key",
        "refreshMs: TS declares it, and Python neither reads nor ignores it",
    ]


def test_finds_no_strict_drift_in_a_model_that_keeps_unknown_keys() -> None:
    assert strict_drift(SECTION, Narrow) == []


def test_checks_a_raw_section_against_the_ts_schema() -> None:
    assert check_section(SECTION, {"channel": "lw_config", "refreshMs": 5}) == []
    assert check_section(SECTION, {"channel": "Bad-Name", "extra": 1}) == [
        "(section): Additional properties are not allowed ('extra' was unexpected)",
        "channel: 'Bad-Name' does not match '^[a-z_][a-z0-9_]*$'",
    ]


def test_loads_the_section_schema_document(tmp_path: Path) -> None:
    file = tmp_path / "sections.json"
    file.write_text(json.dumps({"version": 1, "sections": {"config": SECTION}}))
    assert load_section_schemas(file) == {"config": SECTION}


@pytest.mark.parametrize(
    "text",
    [
        "not json",
        '{"version": 2, "sections": {}}',
        '{"version": 1, "sections": []}',
        '{"version": 1, "sections": {"config": {"type": "nope"}}}',
    ],
)
def test_refuses_a_file_that_is_not_a_section_schema_document(tmp_path: Path, text: str) -> None:
    file = tmp_path / "sections.json"
    file.write_text(text)
    with pytest.raises(LaunchwrightError) as info:
        load_section_schemas(file)
    assert info.value.code == "config.sections.document"
