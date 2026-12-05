"""Train, hash, upload, register: one LoRA from a job to a ``pending`` catalog row.

Run it on a trusted worker, which has the database and the store. An untrusted GPU host runs a
typed broker call instead (``train_outputs.py``), and the control side registers the row after
``done`` (``train_register.py``).
"""

from __future__ import annotations

import asyncio
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any, Protocol

from launchwright.kernel import LaunchwrightError
from launchwright.lora.drivers.trainer.contract import ProgressCallback, TrainJob, TrainResult
from launchwright.lora.services.catalog import (
    SYSTEM_TENANT_ID,
    LoraRecord,
    LoraRegistration,
    OwnerKind,
)
from launchwright.lora.services.trainers import TrainerManager
from launchwright.lora.settings import LoraStorageSettings
from launchwright.storage import StorageManager, assert_key

CONTENT_TYPE = "application/octet-stream"


class LoraRegistry(Protocol):
    """The register call of ``LoraCatalog``."""

    async def register(self, entry: LoraRegistration) -> LoraRecord: ...


class RunFields(Protocol):
    """The training fields of a ``TrainJob`` or a ``TrainCall`` that a catalog row keeps."""

    @property
    def rank(self) -> int: ...
    @property
    def learning_rate(self) -> float: ...
    @property
    def resolution(self) -> int: ...
    @property
    def seed(self) -> int: ...


def run_meta(
    steps: int,
    final_loss: float | None,
    fields: RunFields,
    alpha: int,
    meta: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    """The ``meta`` of a catalog row: the run facts, the training fields, then ``meta``."""
    return {
        "steps": steps,
        "finalLoss": final_loss,
        "rank": fields.rank,
        "alpha": alpha,
        "learningRate": fields.learning_rate,
        "resolution": fields.resolution,
        "seed": fields.seed,
        **dict(meta or {}),
    }


def lora_key(
    storage: StorageManager, settings: LoraStorageSettings, tenant_id: str, sha256: str
) -> str:
    """``<tenant>/<prefix>/<sha256>.safetensors``, or the key of the configured template."""
    if settings.template is not None:
        variables = {"tenant": tenant_id, "module": "lora", "id": sha256}
        return storage.key(settings.template, variables)
    return assert_key(f"{tenant_id}/{settings.prefix}/{sha256}.safetensors")


@dataclass(frozen=True)
class TrainedLora:
    """The catalog row and the trainer result of one run."""

    record: LoraRecord
    result: TrainResult


class LoraTraining:
    """``train`` runs a trainer driver, uploads the file and registers a ``pending`` row."""

    def __init__(
        self,
        trainers: TrainerManager,
        storage: StorageManager,
        catalog: LoraRegistry,
        settings: LoraStorageSettings | None = None,
    ) -> None:
        self.trainers = trainers
        self.storage = storage
        self.catalog = catalog
        self.settings = settings or LoraStorageSettings()

    def storage_key(self, tenant_id: str, sha256: str) -> str:
        return lora_key(self.storage, self.settings, tenant_id, sha256)

    async def train(
        self,
        job: TrainJob,
        *,
        tenant_id: str,
        owner_kind: OwnerKind,
        created_by: str,
        owner_id: str | None = None,
        trainer: str | None = None,
        on_progress: ProgressCallback | None = None,
        meta: Mapping[str, Any] | None = None,
    ) -> TrainedLora:
        """Train ``job`` with ``trainer`` (the default trainer when None) and register it.

        The trainer runs in a worker thread. ``owner_kind`` ``system`` stores the file and the
        row under ``SYSTEM_TENANT_ID``. Raise ``lora.base.unsupported`` before the run when the
        trainer does not train ``job.base``, and ``lora.storage.put`` when the upload fails.
        """
        driver = self.trainers.driver(trainer)
        self.trainers.bases.check_trainer(job.base, driver.name)
        result = await asyncio.to_thread(driver.train, job, on_progress)
        tenant = SYSTEM_TENANT_ID if owner_kind == "system" else tenant_id
        key = self.storage_key(tenant, result.sha256)
        store = self.storage.driver(self.settings.driver)
        try:
            with result.path.open("rb") as body:
                await asyncio.to_thread(
                    store.put,
                    key,
                    body,
                    content_type=CONTENT_TYPE,
                    metadata={"sha256": result.sha256},
                )
        except (OSError, LaunchwrightError) as error:
            raise LaunchwrightError(
                "lora.storage.put",
                f"the upload of LoRA '{job.name}' to the store failed: {error}",
                context={"key": key, "driver": store.name},
            ) from error
        record = await self.catalog.register(
            LoraRegistration(
                tenant_id=tenant,
                owner_kind=owner_kind,
                owner_id=owner_id,
                name=job.name,
                base_model=job.base,
                sha256=result.sha256,
                size_bytes=result.size,
                storage_key=key,
                created_by=created_by,
                trigger_words=tuple(job.trigger_words),
                trainer=result.trainer,
                meta=run_meta(result.steps, result.final_loss, job, job.network_alpha, meta),
            )
        )
        return TrainedLora(record=record, result=result)
