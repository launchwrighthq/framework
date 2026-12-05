"""Settings section ``storage`` of launchwright-storage. The keys are those of the TS config."""

from typing import Any

from launchwright.kernel import SectionModel
from launchwright.storage.services.keys import KeyTemplate, check_template_names
from pydantic import Field, field_validator


class StorageSettings(SectionModel):
    """The default driver, the config of each driver and the key templates by name."""

    ts_keys = frozenset({"http"})

    default: str = Field(default="local", min_length=1)
    drivers: dict[str, dict[str, Any]] = {}
    templates: dict[str, KeyTemplate] = {}

    @field_validator("templates")
    @classmethod
    def _names(cls, value: dict[str, KeyTemplate]) -> dict[str, KeyTemplate]:
        check_template_names(value)
        return value
