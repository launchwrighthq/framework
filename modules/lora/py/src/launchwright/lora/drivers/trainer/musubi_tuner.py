"""The ``musubi-tuner`` trainer: kohya-ss musubi-tuner for Wan, Qwen-Image and HunyuanVideo.

The driver writes the dataset TOML of musubi-tuner and runs three modules of one architecture
(``MUSUBI_ARCHS``): the latent cache, the text encoder cache and the training network, each as
``<command> musubi_tuner.<module> <args>``. ``command`` defaults to ``python -m``. Progress comes
from the ``steps:`` bar of the training module. The LoRA file is
``<work_dir>/output/<name>.safetensors``.
"""

from __future__ import annotations

import json
from collections.abc import Mapping
from pathlib import Path
from typing import Any

from launchwright.kernel import BaseDriver
from launchwright.lora.services.bases import DEFAULT_BASES, BaseTable, LoraBase, MusubiArch
from launchwright.lora.services.progress import ProgressParser
from launchwright.lora.services.runner import TrainerConfig, run_command

from .contract import (
    CAPABILITIES,
    TRAINER_SPEC_VERSION,
    ProgressCallback,
    TrainJob,
    TrainResult,
    check_job,
    collect_output,
    job_error,
)

NAME = "musubi-tuner"
PACKAGE = "musubi_tuner"


class MusubiConfig(TrainerConfig):
    """``command`` defaults to ``python -m``; set ``cwd`` to the musubi-tuner checkout."""

    command: tuple[str, ...] = ("python", "-m")
    discrete_flow_shift: float = 3.0
    text_batch_size: int = 16


def dataset_toml(job: TrainJob) -> str:
    """The dataset config of musubi-tuner: the images as one image dataset."""
    return "\n".join(
        [
            "[general]",
            f"resolution = [{job.resolution}, {job.resolution}]",
            'caption_extension = ".txt"',
            f"batch_size = {job.batch_size}",
            "enable_bucket = true",
            "bucket_no_upscale = false",
            "",
            "[[datasets]]",
            f"image_directory = {json.dumps(str(job.dataset))}",
            f"cache_directory = {json.dumps(str(job.work_dir / 'cache'))}",
            "num_repeats = 1",
            "",
        ]
    )


def option_args(options: Mapping[str, Any]) -> list[str]:
    """``{"fp8_base": True, "max_data_loader_n_workers": 2}`` as ``--fp8_base
    --max_data_loader_n_workers 2``. False and None leave the flag out."""
    args: list[str] = []
    for key, value in options.items():
        if value is None or value is False:
            continue
        args.append(f"--{key}")
        if value is True:
            continue
        if isinstance(value, list | tuple):
            args.extend(str(item) for item in value)
        else:
            args.append(str(value))
    return args


def _helpers(job: TrainJob, pairs: tuple[tuple[str, str], ...]) -> list[str]:
    args: list[str] = []
    for flag, helper in pairs:
        path = job.helpers.get(helper)
        if not path:
            raise job_error(
                f"helpers.{helper}", f"musubi-tuner needs helper '{helper}' for base {job.base}"
            )
        args += [flag, path]
    return args


def musubi_commands(
    job: TrainJob, base: LoraBase, config: Path, settings: MusubiConfig
) -> list[list[str]]:
    """The three argvs of one LoRA: latent cache, text encoder cache, training."""
    arch: MusubiArch = base.musubi_arch()
    prefix = list(settings.command)
    dataset = ["--dataset_config", str(config)]
    latents = [*prefix, f"{PACKAGE}.{arch.latents}", *dataset, *_helpers(job, arch.latents_helpers)]
    if base.musubi.get("i2v"):
        latents.append("--i2v")
    text = [*prefix, f"{PACKAGE}.{arch.text}", *dataset, *_helpers(job, arch.text_helpers)]
    text += ["--batch_size", str(settings.text_batch_size)]
    train = [*prefix, f"{PACKAGE}.{arch.train}"]
    if base.musubi.get("task"):
        train += ["--task", str(base.musubi["task"])]
    train += ["--dit", job.model, *dataset, *_helpers(job, arch.train_helpers)]
    train += ["--sdpa", "--mixed_precision", "bf16", "--optimizer_type", "adamw8bit"]
    train += ["--learning_rate", f"{job.learning_rate:g}", "--gradient_checkpointing"]
    train += ["--network_module", arch.network_module]
    train += ["--network_dim", str(job.rank), "--network_alpha", str(job.network_alpha)]
    train += ["--timestep_sampling", "shift"]
    train += ["--discrete_flow_shift", f"{settings.discrete_flow_shift:g}"]
    train += ["--max_train_steps", str(job.steps), "--save_every_n_steps", str(job.steps)]
    train += ["--seed", str(job.seed), "--output_dir", str(job.output_dir)]
    train += ["--output_name", job.name, *option_args(job.options)]
    return [latents, text, train]


class MusubiTunerTrainer(BaseDriver):
    """Runs the musubi-tuner caches and training for one job."""

    def __init__(self, config: Mapping[str, Any], bases: BaseTable | None = None) -> None:
        super().__init__(NAME, TRAINER_SPEC_VERSION, CAPABILITIES)
        self.config = MusubiConfig.model_validate(dict(config))
        self.bases = bases or BaseTable(DEFAULT_BASES)

    def write_config(self, job: TrainJob) -> Path:
        self.bases.check_trainer(job.base, NAME).musubi_arch()
        path = job.config_dir / "dataset.toml"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(dataset_toml(job))
        return path

    def commands(self, job: TrainJob, config: Path) -> list[list[str]]:
        return musubi_commands(job, self.bases.check_trainer(job.base, NAME), config, self.config)

    def output_path(self, job: TrainJob) -> Path:
        return job.output_dir / f"{job.name}.safetensors"

    def train(self, job: TrainJob, on_progress: ProgressCallback | None = None) -> TrainResult:
        check_job(job)
        config = self.write_config(job)
        steps = self.commands(job, config)
        job.output_dir.mkdir(parents=True, exist_ok=True)
        parser = ProgressParser("steps:")

        def on_train_line(line: str) -> None:
            reading = parser.feed(line)
            if reading is not None and on_progress is not None:
                on_progress(reading)

        for argv in steps[:-1]:
            run_command(
                argv, trainer=NAME, config=self.config, log_path=job.log_path, on_line=_skip
            )
        run_command(
            steps[-1],
            trainer=NAME,
            config=self.config,
            log_path=job.log_path,
            on_line=on_train_line,
        )
        return collect_output(NAME, job, self.output_path(job), config, parser.last)


def _skip(_line: str) -> None:
    return None
