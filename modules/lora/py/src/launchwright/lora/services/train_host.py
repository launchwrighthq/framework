"""The host side of a training call: fetch the images, build the dataset, run the trainer.

A GPU host holds a broker token and no store key. ``fetch`` gives the bytes of one image by
sha256, for example a GET of the URL that ``HttpBrokerClient.weight_url`` presigns.
"""

from __future__ import annotations

import asyncio
import hashlib
from collections.abc import Awaitable, Callable, Mapping
from pathlib import Path
from typing import Any

from launchwright.kernel import LaunchwrightError

from ..drivers.trainer.contract import ProgressCallback, TrainJob, TrainResult
from .dataset import Dataset, DatasetImage, build_dataset
from .train_call import TrainCall, parse_call
from .trainers import TrainerManager

BlobFetch = Callable[[str], Awaitable[bytes]]


async def fetch_image(fetch: BlobFetch, sha256: str, size: int) -> bytes:
    """The bytes of one image. Raise ``lora.call.blob`` when the sha256 or the size differ."""
    data = await fetch(sha256)
    if len(data) != size or hashlib.sha256(data).hexdigest() != sha256:
        raise LaunchwrightError(
            "lora.call.blob",
            "a fetched image does not match its sha256 and size",
            context={"sha256": sha256, "size": size, "got": len(data)},
        )
    return data


async def materialize(call: TrainCall, folder: Path, fetch: BlobFetch) -> Dataset:
    """Fetch every image of ``call`` and write the dataset folder with ``build_dataset``."""
    images = [
        DatasetImage(await fetch_image(fetch, image.sha256, image.size), image.caption)
        for image in call.images
    ]
    return build_dataset(images, call.trigger_word, folder)


def call_job(call: TrainCall, dataset: Dataset, work_dir: Path) -> TrainJob:
    return TrainJob(
        name=call.name,
        base=call.base,
        model=call.model,
        dataset=dataset.folder,
        work_dir=work_dir,
        trigger_words=(call.trigger_word,),
        steps=call.steps,
        rank=call.rank,
        alpha=call.alpha,
        learning_rate=call.learning_rate,
        resolution=call.resolution,
        batch_size=call.batch_size,
        seed=call.seed,
        helpers=call.helpers,
        options=call.options,
    )


async def run_train_call(
    payload: Mapping[str, Any],
    *,
    trainers: TrainerManager,
    work_dir: Path,
    fetch: BlobFetch,
    on_progress: ProgressCallback | None = None,
) -> TrainResult:
    """Run one claimed call. ``payload`` is ``Call.payload`` of the broker.

    ``work_dir`` must be new or empty, for example ``<root>/<call id>-<attempts>``. The dataset
    goes to ``<work_dir>/dataset``. Raise ``lora.call.invalid``, ``lora.base.unsupported`` before
    any fetch, ``lora.call.blob``, ``lora.dataset.invalid``, or an error of the trainer.
    """
    call = parse_call(payload)
    driver = trainers.driver(call.trainer)
    trainers.bases.check_trainer(call.base, driver.name)
    if work_dir.exists() and any(work_dir.iterdir()):
        raise LaunchwrightError(
            "lora.call.work_dir",
            "the work folder of a call must be empty",
            context={"work_dir": str(work_dir)},
        )
    dataset = await materialize(call, work_dir / "dataset", fetch)
    job = call_job(call, dataset, work_dir)
    return await asyncio.to_thread(driver.train, job, on_progress)
