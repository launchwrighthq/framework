"""The ``trainer`` driver kind: one LoRA from a dataset folder and a base model."""

from __future__ import annotations

import math
import re
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Protocol, runtime_checkable

from launchwright.kernel import Driver, LaunchwrightError, hash_file

TRAINER_SPEC_VERSION = "1"

#: ``progress``: the driver calls ``on_progress`` during training. ``loss``: progress readings
#: carry the loss.
CAPABILITIES = frozenset({"progress", "loss"})

#: The image files of a dataset. A caption is a ``.txt`` file with the same stem.
IMAGE_SUFFIXES = frozenset({".png", ".jpg", ".jpeg", ".webp"})

NAME = re.compile(r"^[a-z0-9][a-z0-9._-]{0,63}$")


@dataclass(frozen=True)
class TrainJob:
    """One training run.

    ``model`` is the path of the base model (a folder or a file, for example a ``weights`` set).
    ``dataset`` holds the images and one ``.txt`` caption per image. The trainer writes its
    config, its log and its output under ``work_dir``. ``helpers`` names the other model files
    that a trainer needs, for example ``{"vae": ..., "t5": ...}`` for musubi-tuner and Wan.
    ``options`` go to the trainer as they are: keys of the ai-toolkit ``process`` entry, or
    ``--<key> <value>`` arguments of the musubi-tuner training script.
    """

    name: str
    base: str
    model: str
    dataset: Path
    work_dir: Path
    trigger_words: tuple[str, ...] = ()
    steps: int = 2000
    rank: int = 16
    alpha: int | None = None
    learning_rate: float = 1e-4
    resolution: int = 1024
    batch_size: int = 1
    seed: int = 42
    helpers: Mapping[str, str] = field(default_factory=dict)
    options: Mapping[str, Any] = field(default_factory=dict)

    @property
    def network_alpha(self) -> int:
        return self.alpha if self.alpha is not None else self.rank

    @property
    def config_dir(self) -> Path:
        return self.work_dir / "config"

    @property
    def output_dir(self) -> Path:
        return self.work_dir / "output"

    @property
    def log_path(self) -> Path:
        return self.work_dir / "train.log"


@dataclass(frozen=True)
class TrainProgress:
    """One progress reading. ``loss`` is None when the line has no loss."""

    step: int
    total: int
    loss: float | None = None

    @property
    def fraction(self) -> float:
        return self.step / self.total if self.total else 0.0


@dataclass(frozen=True)
class TrainResult:
    """The output of a finished run: the LoRA file, its sha256 and size, and the run facts."""

    trainer: str
    path: Path
    sha256: str
    size: int
    steps: int
    final_loss: float | None
    config: Path
    log: Path


ProgressCallback = Callable[[TrainProgress], None]


@runtime_checkable
class LoraTrainer(Driver, Protocol):
    """A LoRA trainer.

    ``write_config`` writes the trainer's config file for a job and returns its path. ``train``
    writes the config, runs the trainer, and returns the output file with its sha256. Errors:
    ``lora.job.invalid``, ``lora.base.unknown``, ``lora.base.unsupported``,
    ``lora.trainer.failed``, ``lora.trainer.timeout``, ``lora.trainer.output``.
    """

    def write_config(self, job: TrainJob) -> Path: ...

    def train(self, job: TrainJob, on_progress: ProgressCallback | None = None) -> TrainResult: ...


def job_error(field_name: str, message: str, value: Any = None) -> LaunchwrightError:
    return LaunchwrightError(
        "lora.job.invalid",
        f"train job: {message}",
        context={"field": field_name, **({} if value is None else {"value": value})},
    )


def check_job(job: TrainJob) -> list[Path]:
    """Raise ``lora.job.invalid`` for a bad job. Return the images of the dataset, sorted."""
    if not NAME.match(job.name):
        raise job_error("name", f"name must match {NAME.pattern}", job.name)
    for name, value in (("steps", job.steps), ("rank", job.rank), ("batch_size", job.batch_size)):
        if not isinstance(value, int) or value < 1:
            raise job_error(name, f"{name} must be an integer of 1 or more", value)
    if job.alpha is not None and job.alpha < 1:
        raise job_error("alpha", "alpha must be 1 or more", job.alpha)
    if not math.isfinite(job.learning_rate) or job.learning_rate <= 0:
        raise job_error("learning_rate", "learning_rate must be more than 0", job.learning_rate)
    if job.resolution < 64 or job.resolution % 8:
        raise job_error(
            "resolution", "resolution must be a multiple of 8 of 64 or more", job.resolution
        )
    if not job.model:
        raise job_error("model", "model must name the base model path")
    if any(not word.strip() for word in job.trigger_words):
        raise job_error("trigger_words", "a trigger word must not be blank")
    if not job.dataset.is_dir():
        raise job_error("dataset", f"dataset folder {job.dataset} does not exist")
    images = sorted(p for p in job.dataset.iterdir() if p.suffix.lower() in IMAGE_SUFFIXES)
    if not images:
        raise job_error("dataset", f"dataset folder {job.dataset} has no image")
    return images


def sha256_file(path: Path) -> tuple[str, int]:
    """The sha256 hex digest and the size of a file."""
    return hash_file(path), path.stat().st_size


def collect_output(
    trainer: str, job: TrainJob, path: Path, config: Path, last: TrainProgress | None
) -> TrainResult:
    """The result of a run whose LoRA file is ``path``. Raise ``lora.trainer.output`` when the
    trainer wrote no file or an empty file."""
    if not path.is_file() or path.stat().st_size == 0:
        raise LaunchwrightError(
            "lora.trainer.output",
            f"trainer '{trainer}' exited 0 but wrote no LoRA file at {path}",
            context={"trainer": trainer, "path": str(path), "log": str(job.log_path)},
        )
    sha256, size = sha256_file(path)
    return TrainResult(
        trainer=trainer,
        path=path,
        sha256=sha256,
        size=size,
        steps=last.step if last is not None else 0,
        final_loss=last.loss if last is not None else None,
        config=config,
        log=job.log_path,
    )
