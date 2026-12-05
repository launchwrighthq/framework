"""The host side of a typed training call: inputs from presigned GETs, outputs to the slots.

Slot 0 gets the LoRA file and slot 1 the ``TrainSummary``. ``done`` of the broker takes the
returned references and checks each object in the store before the call ends.
"""

from __future__ import annotations

import hashlib
from collections.abc import Awaitable, Callable, Mapping, Sequence
from pathlib import Path
from typing import Any, Protocol

from launchwright.kernel import LaunchwrightError

from ..drivers.trainer.contract import ProgressCallback
from .train_call import TrainSummary, parse_call
from .train_host import run_train_call
from .trainers import TrainerManager

#: The GET of one presigned URL.
UrlGet = Callable[[str], Awaitable[bytes]]
#: The PUT of one file to a presigned URL.
UrlPut = Callable[[str, Path], Awaitable[None]]
LORA_SLOT = 0
SUMMARY_SLOT = 1
SUMMARY_FILE = "summary.json"


class CallInput(Protocol):
    @property
    def sha256(self) -> str: ...
    @property
    def url(self) -> str: ...


class CallSlot(Protocol):
    @property
    def key(self) -> str: ...
    @property
    def url(self) -> str: ...


class TypedCall(Protocol):
    """The fields of a claimed ``gpu`` ``Call`` that a training call reads."""

    @property
    def params(self) -> Mapping[str, Any]: ...
    @property
    def inputs(self) -> Sequence[CallInput]: ...
    @property
    def outputs(self) -> Sequence[CallSlot]: ...


def output_ref(key: str, sha256: str, size: int) -> dict[str, Any]:
    return {"key": key, "sha256": sha256, "size": size}


def input_urls(call: TypedCall) -> dict[str, str]:
    """The GET URL of each image. Raise ``lora.call.slots`` or ``lora.call.blob`` first."""
    if len(call.outputs) <= SUMMARY_SLOT:
        raise LaunchwrightError(
            "lora.call.slots",
            "a training call needs two output slots",
            context={"slots": len(call.outputs)},
        )
    urls = {source.sha256: source.url for source in call.inputs}
    for image in parse_call(call.params).images:
        if image.sha256 not in urls:
            raise LaunchwrightError(
                "lora.call.blob",
                "the call has no input for an image",
                context={"sha256": image.sha256},
            )
    return urls


async def run_typed_train_call(
    call: TypedCall,
    *,
    trainers: TrainerManager,
    work_dir: Path,
    get: UrlGet,
    put: UrlPut,
    on_progress: ProgressCallback | None = None,
) -> list[dict[str, Any]]:
    """Run a claimed typed call and return the ``outputs`` of its ``done``.

    Raise as ``run_train_call`` does, plus ``lora.call.slots``. No GET and no PUT happen before
    the payload, the slots, the inputs and the base pass their checks.
    """
    urls = input_urls(call)

    async def fetch(sha256: str) -> bytes:
        return await get(urls[sha256])

    result = await run_train_call(
        call.params, trainers=trainers, work_dir=work_dir, fetch=fetch, on_progress=on_progress
    )
    summary = TrainSummary(
        trainer=result.trainer,
        steps=result.steps,
        final_loss=result.final_loss,
        sha256=result.sha256,
        size=result.size,
    )
    body = summary.model_dump_json(by_alias=True).encode()
    summary_path = work_dir / SUMMARY_FILE
    summary_path.write_bytes(body)
    lora, record = call.outputs[LORA_SLOT], call.outputs[SUMMARY_SLOT]
    await put(lora.url, result.path)
    await put(record.url, summary_path)
    return [
        output_ref(lora.key, result.sha256, result.size),
        output_ref(record.key, hashlib.sha256(body).hexdigest(), len(body)),
    ]
