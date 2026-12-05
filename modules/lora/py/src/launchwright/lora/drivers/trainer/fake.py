"""The ``fake`` trainer: no process, no GPU. It trains every base of the table.

It writes a JSON config, reports about ten progress readings with a falling loss, and writes a
small LoRA file whose bytes follow the job (name, base, steps, rank, seed and the dataset file
names). The same job gives the same sha256.
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Mapping
from pathlib import Path
from typing import Any

from launchwright.kernel import BaseDriver
from launchwright.lora.services.bases import DEFAULT_BASES, BaseTable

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

NAME = "fake"
MAGIC = b"LW-FAKE-LORA\n"


class FakeTrainer(BaseDriver):
    """A trainer for tests and local runs. ``runs`` lists the job names that it trained."""

    def __init__(self, config: Mapping[str, Any] | None = None, bases: BaseTable | None = None):
        super().__init__(NAME, TRAINER_SPEC_VERSION, CAPABILITIES)
        self.bases = bases or BaseTable(DEFAULT_BASES)
        self.runs: list[str] = []

    def _spec(self, job: TrainJob, images: list[Path]) -> dict[str, Any]:
        return {
            "name": job.name,
            "base": job.base,
            "model": job.model,
            "steps": job.steps,
            "rank": job.rank,
            "alpha": job.network_alpha,
            "learning_rate": job.learning_rate,
            "seed": job.seed,
            "trigger_words": list(job.trigger_words),
            "images": [p.name for p in images],
        }

    def write_config(self, job: TrainJob) -> Path:
        self.bases.check_trainer(job.base, NAME)
        images = check_job(job)
        path = job.config_dir / f"{job.name}.json"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(self._spec(job, images), indent=2, sort_keys=True))
        return path

    def train(self, job: TrainJob, on_progress: ProgressCallback | None = None) -> TrainResult:
        images = check_job(job)
        config = self.write_config(job)
        every = max(1, job.steps // 10)
        last: TrainProgress | None = None
        job.log_path.parent.mkdir(parents=True, exist_ok=True)
        with job.log_path.open("a") as log:
            for step in [*range(every, job.steps, every), job.steps]:
                last = TrainProgress(step=step, total=job.steps, loss=round(1.0 / (1 + step), 6))
                log.write(f"{job.name}: {step}/{job.steps} loss: {last.loss}\n")
                if on_progress is not None:
                    on_progress(last)
        spec = json.dumps(self._spec(job, images), sort_keys=True).encode()
        out = job.output_dir / f"{job.name}.safetensors"
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_bytes(MAGIC + hashlib.sha256(spec).digest() + spec)
        self.runs.append(job.name)
        return collect_output(NAME, job, out, config, last)
