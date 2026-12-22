"""The ``ai-toolkit`` trainer: ostris ai-toolkit, one ``sd_trainer`` job per LoRA.

The driver writes the job as JSON (ai-toolkit reads ``.json`` and ``.yaml`` job files) and runs
``<command> <config>``, for example ``python run.py /work/config/style.json`` in the ai-toolkit
checkout. Progress comes from the tqdm bar whose label is the job name. The LoRA file is
``<work_dir>/output/<name>/<name>.safetensors``.
"""

from __future__ import annotations

import json
from collections.abc import Mapping
from pathlib import Path
from typing import Any

from launchwright.kernel import BaseDriver
from launchwright.lora.services.bases import DEFAULT_BASES, BaseTable, LoraBase
from launchwright.lora.services.progress import ProgressParser
from launchwright.lora.services.runner import TrainerConfig, run_command

from .contract import (
    CAPABILITIES,
    TRAINER_SPEC_VERSION,
    ProgressCallback,
    TrainJob,
    TrainProgress,
    TrainResult,
    check_job,
    collect_output,
)

NAME = "ai-toolkit"


class AiToolkitConfig(TrainerConfig):
    """``command`` defaults to ``python run.py``; set ``cwd`` to the ai-toolkit checkout."""

    command: tuple[str, ...] = ("python", "run.py")
    device: str = "cuda:0"


def toolkit_job(job: TrainJob, base: LoraBase, device: str = "cuda:0") -> dict[str, Any]:
    """The ai-toolkit job of one LoRA: an ``extension`` job with one ``sd_trainer`` process."""
    process: dict[str, Any] = {
        "type": "sd_trainer",
        "training_folder": str(job.output_dir),
        "device": device,
        "network": {"type": "lora", "linear": job.rank, "linear_alpha": job.network_alpha},
        "save": {"dtype": "float16", "save_every": job.steps, "max_step_saves_to_keep": 1},
        "datasets": [
            {
                "folder_path": str(job.dataset),
                "caption_ext": "txt",
                "caption_dropout_rate": 0.05,
                "cache_latents_to_disk": True,
                "resolution": [job.resolution],
            }
        ],
        "train": {
            "batch_size": job.batch_size,
            "steps": job.steps,
            "gradient_accumulation_steps": 1,
            "train_unet": True,
            "train_text_encoder": False,
            "gradient_checkpointing": True,
            "noise_scheduler": base.noise_scheduler,
            "optimizer": "adamw8bit",
            "lr": job.learning_rate,
            "dtype": "bf16",
            "seed": job.seed,
        },
        "model": {**dict(base.ai_toolkit), "name_or_path": job.model},
        "meta": {"name": "[name]", "version": "1.0"},
    }
    if job.trigger_words:
        process["trigger_word"] = job.trigger_words[0]
    process.update(dict(job.options))
    return {"job": "extension", "config": {"name": job.name, "process": [process]}}


class AiToolkitTrainer(BaseDriver):
    """Runs ai-toolkit for one job and gives the LoRA file with its sha256."""

    def __init__(self, config: Mapping[str, Any], bases: BaseTable | None = None) -> None:
        super().__init__(NAME, TRAINER_SPEC_VERSION, CAPABILITIES)
        self.config = AiToolkitConfig.model_validate(dict(config))
        self.bases = bases or BaseTable(DEFAULT_BASES)

    def write_config(self, job: TrainJob) -> Path:
        base = self.bases.check_trainer(job.base, NAME)
        path = job.config_dir / f"{job.name}.json"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(toolkit_job(job, base, self.config.device), indent=2))
        return path

    def output_path(self, job: TrainJob) -> Path:
        return job.output_dir / job.name / f"{job.name}.safetensors"

    def train(self, job: TrainJob, on_progress: ProgressCallback | None = None) -> TrainResult:
        check_job(job)
        config = self.write_config(job)
        parser = ProgressParser(f"{job.name}:")

        def on_line(line: str) -> None:
            reading: TrainProgress | None = parser.feed(line)
            if reading is not None and on_progress is not None:
                on_progress(reading)

        run_command(
            [*self.config.command, str(config)],
            trainer=NAME,
            config=self.config,
            log_path=job.log_path,
            on_line=on_line,
        )
        return collect_output(NAME, job, self.output_path(job), config, parser.last)
