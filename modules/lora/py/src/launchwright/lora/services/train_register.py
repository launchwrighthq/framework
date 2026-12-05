"""The control side after ``done`` of a typed training call: place the LoRA file, register it.

The broker checked each output in the store before ``done``. The register step reads the summary
again, checks that it names the LoRA output, copies the file from its slot to the catalog key,
hashes the bytes at that key and inserts a ``pending`` row with ``LoraCatalog.register``.
"""

from __future__ import annotations

import asyncio
import hashlib
from collections.abc import Mapping, Sequence
from typing import Any

from launchwright.kernel import LaunchwrightError
from launchwright.storage import StorageDriver, StorageManager, object_sha256
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from ..settings import LoraStorageSettings
from .catalog import SYSTEM_TENANT_ID, LoraRecord, LoraRegistration, OwnerKind
from .train_call import TrainCall, TrainSummary
from .train_outputs import LORA_SLOT, SUMMARY_SLOT
from .training import CONTENT_TYPE, LoraRegistry, lora_key, run_meta


class OutputRef(BaseModel):
    """One output of ``done``: the ``ObjectRef`` fields of ``gpu``."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    key: str = Field(min_length=1)
    sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    size: int = Field(gt=0)


def output_error(reason: str, key: str | None = None) -> LaunchwrightError:
    context = {"reason": reason, **({} if key is None else {"key": key})}
    message = f"the outputs of the training call are refused: {reason}"
    return LaunchwrightError("lora.call.output", message, context=context)


def parse_outputs(outputs: Sequence[Mapping[str, Any]]) -> tuple[OutputRef, OutputRef]:
    """The LoRA output and the summary output. Raise ``lora.call.output``."""
    if len(outputs) <= SUMMARY_SLOT:
        raise output_error("a training call has two outputs")
    try:
        lora, summary = (OutputRef.model_validate(outputs[n]) for n in (LORA_SLOT, SUMMARY_SLOT))
    except ValidationError as error:
        raise output_error("an output is not a key, a sha256 and a size") from error
    return lora, summary


def read_summary(source: StorageDriver, ref: OutputRef, lora: OutputRef) -> TrainSummary:
    """The summary in the store, when it matches ``ref`` and names ``lora``."""
    body = source.get(ref.key)
    if body is None or len(body) != ref.size or hashlib.sha256(body).hexdigest() != ref.sha256:
        raise output_error("the summary is missing or differs", ref.key)
    try:
        summary = TrainSummary.model_validate_json(body)
    except ValidationError as error:
        raise output_error("the summary is not a training summary", ref.key) from error
    if (summary.sha256, summary.size) != (lora.sha256, lora.size):
        raise output_error("the summary names another LoRA file", ref.key)
    return summary


def place(source: StorageDriver, target: StorageDriver, lora: OutputRef, key: str) -> None:
    """Copy the LoRA file from its slot to ``key`` of ``target``, unless ``key`` holds it.

    The slot keeps its PUT URL after ``done``, so the bytes at ``key`` must hash to the sha256.
    """
    found = source.head(lora.key)
    if found is None or found.size != lora.size:
        raise output_error("the LoRA file is missing or has another size", lora.key)
    if object_sha256(target, key) == lora.sha256:
        return
    try:
        copy_object(source, target, lora, key)
        placed = object_sha256(target, key)
    except (OSError, LaunchwrightError) as error:
        raise LaunchwrightError(
            "lora.storage.put", "the LoRA file did not reach its catalog key", context={"key": key}
        ) from error
    if placed != lora.sha256:
        target.delete(key)
        raise output_error("the LoRA file differs from its sha256", lora.key)


def copy_object(source: StorageDriver, target: StorageDriver, lora: OutputRef, key: str) -> None:
    """A copy inside one driver, or a get and a put across two drivers."""
    if source.name == target.name:
        source.copy(lora.key, key)
        return
    body = source.get(lora.key)
    if body is None:
        raise LaunchwrightError("lora.storage.get", "the LoRA slot is empty", context={"key": key})
    target.put(key, body, content_type=CONTENT_TYPE, metadata={"sha256": lora.sha256})


class TrainCallRegistrar:
    """``register`` turns the outputs of a typed training call into a ``pending`` catalog row.

    ``calls_driver`` is the storage driver of the broker call objects (the default driver).
    """

    def __init__(
        self,
        storage: StorageManager,
        catalog: LoraRegistry,
        settings: LoraStorageSettings | None = None,
        *,
        calls_driver: str | None = None,
    ) -> None:
        self.storage = storage
        self.catalog = catalog
        self.settings = settings or LoraStorageSettings()
        self.calls_driver = calls_driver

    async def register(
        self,
        call: TrainCall,
        outputs: Sequence[Mapping[str, Any]],
        *,
        tenant_id: str,
        owner_kind: OwnerKind,
        created_by: str,
        owner_id: str | None = None,
        meta: Mapping[str, Any] | None = None,
    ) -> LoraRecord:
        """Register the LoRA of ``call``. ``outputs`` is ``outputs`` of the job result, or of a
        reused ``Submitted``. Raise ``lora.call.output`` or ``lora.storage.put`` first."""
        lora, summary_ref = parse_outputs(outputs)
        source = self.storage.driver(self.calls_driver)
        summary = await asyncio.to_thread(read_summary, source, summary_ref, lora)
        tenant = SYSTEM_TENANT_ID if owner_kind == "system" else tenant_id
        key = lora_key(self.storage, self.settings, tenant, lora.sha256)
        target = self.storage.driver(self.settings.driver)
        await asyncio.to_thread(place, source, target, lora, key)
        alpha = call.alpha if call.alpha is not None else call.rank
        return await self.catalog.register(
            LoraRegistration(
                tenant_id=tenant,
                owner_kind=owner_kind,
                owner_id=owner_id,
                name=call.name,
                base_model=call.base,
                sha256=lora.sha256,
                size_bytes=lora.size,
                storage_key=key,
                created_by=created_by,
                trigger_words=(call.trigger_word,),
                trainer=summary.trainer,
                meta=run_meta(summary.steps, summary.final_loss, call, alpha, meta),
            )
        )
