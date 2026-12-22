"""Training as a ``gpu`` broker call: the payload, the staging of the images and the enqueue.

A broker call is a job of the shared job table whose kind is a host service (default
``lora.train``). The payload names each image by sha256. The control side puts each image at
``<prefix>/sha256/<hex>``, the blob layout that the broker presigns at ``POST /v1/weights/url``.
``train_request`` gives the same call as a typed call, whose outputs the broker checks.
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Mapping
from datetime import datetime
from typing import Any, Literal, Protocol

from launchwright.kernel import LaunchwrightError
from launchwright.storage import StorageDriver
from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator
from pydantic.alias_generators import to_camel

from ..drivers.trainer.contract import NAME
from .dataset import (
    MAX_CAPTION,
    MAX_IMAGES,
    MIN_IMAGES,
    Dataset,
    check_trigger_word,
    starts_with_trigger,
)

TRAIN_SERVICE = "lora.train"
#: The ``version`` of a typed call. A new value gives a new digest, so no old output is reused.
TRAIN_VERSION = "1"
_CONFIG = ConfigDict(extra="forbid")


class CallImage(BaseModel):
    model_config = _CONFIG

    sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    size: int = Field(gt=0)
    format: Literal["png", "jpg", "webp"]
    caption: str = Field(min_length=1, max_length=MAX_CAPTION)


class TrainCall(BaseModel):
    """The payload of one training call. ``model`` is the base model path on the host."""

    model_config = _CONFIG

    name: str = Field(pattern=NAME.pattern)
    base: str = Field(min_length=1)
    model: str = Field(min_length=1)
    trigger_word: str
    images: list[CallImage] = Field(min_length=MIN_IMAGES, max_length=MAX_IMAGES)
    trainer: str | None = None
    steps: int = Field(default=2000, ge=1)
    rank: int = Field(default=16, ge=1)
    alpha: int | None = Field(default=None, ge=1)
    learning_rate: float = Field(default=1e-4, gt=0)
    resolution: int = Field(default=1024, ge=64, multiple_of=8)
    batch_size: int = Field(default=1, ge=1)
    seed: int = 42
    helpers: dict[str, str] = Field(default_factory=dict)
    options: dict[str, Any] = Field(default_factory=dict)

    @model_validator(mode="after")
    def _captions(self) -> TrainCall:
        check_trigger_word(self.trigger_word)
        for index, image in enumerate(self.images):
            if "\n" in image.caption or not starts_with_trigger(image.caption, self.trigger_word):
                raise ValueError(f"caption {index} must be one line that starts with the trigger")
        if len({image.sha256 for image in self.images}) != len(self.images):
            raise ValueError("two images have one sha256")
        return self

    def digest(self) -> str:
        """The sha256 of the canonical JSON of the payload."""
        text = json.dumps(self.model_dump(mode="json"), sort_keys=True, separators=(",", ":"))
        return hashlib.sha256(text.encode()).hexdigest()


class CallQueue(Protocol):
    """The enqueue of a ``launchwright.queue`` driver."""

    async def enqueue(
        self,
        kind: str,
        payload: dict[str, Any],
        *,
        tenant_id: str | None,
        run_at: datetime | None = None,
        priority: int = 0,
        dedupe_key: str | None = None,
        max_attempts: int = 5,
        affinity: str | None = None,
    ) -> str: ...


def parse_call(payload: Mapping[str, Any]) -> TrainCall:
    """Raise ``lora.call.invalid`` for a payload that is not a ``TrainCall``."""
    try:
        return TrainCall.model_validate(payload)
    except (ValidationError, LaunchwrightError) as error:
        raise LaunchwrightError(
            "lora.call.invalid", "the training call payload is not valid"
        ) from error


def train_call(dataset: Dataset, **fields: Any) -> TrainCall:
    """The call for ``dataset``. ``fields`` are the other ``TrainCall`` fields."""
    images = [
        {"sha256": e.sha256, "size": e.size, "format": e.format, "caption": e.caption}
        for e in dataset.entries
    ]
    return parse_call({**fields, "trigger_word": dataset.trigger_word, "images": images})


class TrainSummary(BaseModel):
    """The second output of a typed call: the run facts and the LoRA file it names."""

    model_config = ConfigDict(extra="forbid", alias_generator=to_camel, populate_by_name=True)

    trainer: str = Field(min_length=1)
    steps: int = Field(ge=0)
    final_loss: float | None = None
    sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    size: int = Field(gt=0)


def train_request(
    call: TrainCall, prefix: str = "weights", *, service: str = TRAIN_SERVICE
) -> dict[str, Any]:
    """The ``CallRequest`` fields of ``gpu`` for ``call``: one input per staged image, in order,
    and the call as ``params``. ``prefix`` is the one of ``stage_dataset``."""
    inputs = [
        {"key": blob_key(prefix, image.sha256), "sha256": image.sha256, "size": image.size}
        for image in call.images
    ]
    return {
        "service": service,
        "version": TRAIN_VERSION,
        "inputs": inputs,
        "params": call.model_dump(mode="json"),
    }


def blob_key(prefix: str, sha256: str) -> str:
    return f"{prefix.rstrip('/')}/sha256/{sha256}"


def stage_dataset(dataset: Dataset, store: StorageDriver, prefix: str = "weights") -> list[str]:
    """Put each image at ``<prefix>/sha256/<hex>`` when the store does not hold it.

    ``prefix`` is ``gpu.broker.weights.prefix``. Return the keys that this call wrote.
    """
    written = []
    for entry in dataset.entries:
        key = blob_key(prefix, entry.sha256)
        if store.head(key) is not None:
            continue
        try:
            store.put(key, entry.image.read_bytes(), metadata={"sha256": entry.sha256})
        except (OSError, LaunchwrightError) as error:
            raise LaunchwrightError(
                "lora.storage.put", "a dataset image did not reach the store", context={"key": key}
            ) from error
        written.append(key)
    return written


async def submit_train_call(
    queue: CallQueue,
    call: TrainCall,
    *,
    tenant_id: str | None,
    service: str = TRAIN_SERVICE,
    max_attempts: int = 3,
    affinity: str | None = None,
) -> str:
    """Enqueue the call as a job of kind ``service`` and return the job id.

    The dedupe key is ``<service>:<digest>``, so a second submit of the same call in the same tenant
    while the first is live returns the first job on a queue driver with the ``dedupe`` capability.
    ``affinity`` limits the claim: ``group_affinity("training")`` of ``gpu`` gives the call to the
    machines of that group only.
    """
    return await queue.enqueue(
        service,
        call.model_dump(mode="json"),
        tenant_id=tenant_id,
        dedupe_key=f"{service}:{call.digest()}",
        max_attempts=max_attempts,
        affinity=affinity,
    )
