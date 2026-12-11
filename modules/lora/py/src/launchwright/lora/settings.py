"""Settings section ``lora``. TS reads ``maxLimit``, ``defaultLimit`` and ``versionAttempts``
of the same section."""

from __future__ import annotations

from typing import Any

from launchwright.kernel import SectionModel
from pydantic import ConfigDict, Field
from pydantic.alias_generators import to_camel

from .services.catalog import DEFAULT_LIMIT, VERSION_ATTEMPTS
from .services.url_blobs import MAX_BYTES, TIMEOUT_SECONDS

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
    ``default_limit`` is the page of ``list`` without a limit. ``version_attempts`` is the inserts
    of a register with no version. ``transfer_timeout_seconds`` is the wait of ``UrlBlobs``,
    ``transfer_max_bytes`` its GET body cap, and ``transfer_allow_private`` lets it reach a
    loopback, private or link-local address.
    """

    model_config = _CAMEL

    table: str = Field(default="lora_loras", min_length=1)
    max_limit: int = Field(default=200, ge=1)
    default_limit: int = Field(default=DEFAULT_LIMIT, ge=1)
    version_attempts: int = Field(default=VERSION_ATTEMPTS, ge=1)
    transfer_timeout_seconds: float = Field(default=TIMEOUT_SECONDS, gt=0)
    transfer_max_bytes: int = Field(default=MAX_BYTES, ge=1)
    transfer_allow_private: bool = False
    trainer: TrainerSettings = Field(default_factory=TrainerSettings)
    storage: LoraStorageSettings = Field(default_factory=LoraStorageSettings)
    bases: dict[str, dict[str, Any]] = Field(default_factory=dict)
