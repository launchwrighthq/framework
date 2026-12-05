"""Settings section ``lora``. TS reads ``maxLimit`` of the same section."""

from __future__ import annotations

from typing import Any

from launchwright.kernel import SectionModel
from pydantic import ConfigDict, Field
from pydantic.alias_generators import to_camel

_CAMEL = ConfigDict(extra="forbid", alias_generator=to_camel, populate_by_name=True)


class TrainerSettings(SectionModel):
    """The trainer drivers: ``default`` and the config of each driver (``drivers.<name>``)."""

    model_config = _CAMEL

    default: str = Field(default="fake", min_length=1)
    drivers: dict[str, dict[str, Any]] = Field(default_factory=dict)


class LoraStorageSettings(SectionModel):
    """Where a trained LoRA goes. ``driver`` is a storage driver name (the storage default when
    absent). The key is ``<tenant>/<prefix>/<sha256>.safetensors``, or the storage key template
    ``template`` with the variables ``tenant``, ``module`` (``lora``) and ``id`` (the sha256)."""

    model_config = _CAMEL

    driver: str | None = Field(default=None, min_length=1)
    prefix: str = Field(default="lora", min_length=1)
    template: str | None = Field(default=None, min_length=1)


class LoraSettings(SectionModel):
    """Section ``lora``.

    ``table`` is the physical name of the catalog table; set it when ``db.tables`` renames
    ``lora.loras``. ``bases`` adds or replaces entries of the base-model table.
    """

    model_config = _CAMEL

    table: str = Field(default="lora_loras", min_length=1)
    max_limit: int = Field(default=200, ge=1)
    trainer: TrainerSettings = Field(default_factory=TrainerSettings)
    storage: LoraStorageSettings = Field(default_factory=LoraStorageSettings)
    bases: dict[str, dict[str, Any]] = Field(default_factory=dict)
