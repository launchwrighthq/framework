"""The contract suite of the ``trainer`` driver kind. Every trainer driver runs it.

A case makes a dataset of two small PNG files in a temporary folder. A real trainer runs it with
a stub command that prints realistic progress lines and writes the LoRA file.
"""

from __future__ import annotations

import json
import tempfile
import tomllib
from collections.abc import Callable
from pathlib import Path

from launchwright.kernel import LaunchwrightError, module_fixture
from launchwright.kernel.testing import ContractCase, define_contract
from launchwright.lora.drivers.trainer.contract import (
    TRAINER_SPEC_VERSION,
    LoraTrainer,
    TrainJob,
    TrainProgress,
)

CASES = module_fixture("launchwright.lora", "contract")

PNG = bytes.fromhex(
    "89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de"
    "0000000c4944415408d763f8cfc000000301010018dd8db00000000049454e44ae426082"
)
#: The base model of the contract: a base that every built-in trainer trains.
CONTRACT_BASE = "qwen-image"
CONTRACT_HELPERS = {"vae": "/models/vae.safetensors", "text_encoder": "/models/te.safetensors"}


def make_job(
    root: Path, *, images: int = 2, steps: int = 40, base: str = CONTRACT_BASE
) -> TrainJob:
    """A job with ``images`` PNG files and captions under ``root``."""
    dataset = root / "dataset"
    dataset.mkdir(parents=True, exist_ok=True)
    for i in range(images):
        (dataset / f"img{i:03d}.png").write_bytes(PNG)
        (dataset / f"img{i:03d}.txt").write_text(f"lwstyle, picture {i}")
    return TrainJob(
        name="contract-style",
        base=base,
        model=str(root / "base-model"),
        dataset=dataset,
        work_dir=root / "work",
        trigger_words=("lwstyle",),
        steps=steps,
        rank=8,
        resolution=512,
        helpers=CONTRACT_HELPERS,
    )


def raises(code: str, call: Callable[[], object]) -> LaunchwrightError:
    """Run ``call`` and return the ``LaunchwrightError`` with ``code``. Fail otherwise."""
    try:
        call()
    except LaunchwrightError as error:
        assert error.code == code, f"expected {code}, got {error.code}: {error}"
        return error
    raise AssertionError(f"expected LaunchwrightError {code}, nothing was raised")


def _trains_and_reports_progress(driver: LoraTrainer) -> None:
    with tempfile.TemporaryDirectory() as tmp:
        job = make_job(Path(tmp))
        readings: list[TrainProgress] = []
        result = driver.train(job, readings.append)
        assert result.trainer == driver.name
        assert result.path.is_file() and result.path.stat().st_size == result.size > 0
        assert len(result.sha256) == 64
        assert readings, "a trainer with the progress capability reports progress"
        steps = [r.step for r in readings]
        assert steps == sorted(steps) and len(set(steps)) == len(steps)
        assert readings[-1].step == readings[-1].total == job.steps
        assert result.steps == job.steps
        assert all(r.total == job.steps for r in readings)
        if driver.supports("loss"):
            assert result.final_loss is not None and result.final_loss == readings[-1].loss
        assert result.log.is_file()


def _writes_a_config_file(driver: LoraTrainer) -> None:
    with tempfile.TemporaryDirectory() as tmp:
        job = make_job(Path(tmp))
        path = driver.write_config(job)
        assert path.is_file() and path.is_relative_to(job.work_dir)
        text = path.read_text()
        if path.suffix == ".json":
            json.loads(text)
        elif path.suffix == ".toml":
            tomllib.loads(text)
        else:
            raise AssertionError(f"a config file is JSON or TOML, not {path.suffix}")


def _refuses_an_empty_dataset(driver: LoraTrainer) -> None:
    with tempfile.TemporaryDirectory() as tmp:
        job = make_job(Path(tmp), images=0)
        error = raises("lora.job.invalid", lambda: driver.train(job))
        assert error.context["field"] == "dataset"


def _refuses_a_bad_job(driver: LoraTrainer) -> None:
    with tempfile.TemporaryDirectory() as tmp:
        job = make_job(Path(tmp), steps=0)
        assert raises("lora.job.invalid", lambda: driver.train(job)).context["field"] == "steps"


def _refuses_an_unknown_base(driver: LoraTrainer) -> None:
    with tempfile.TemporaryDirectory() as tmp:
        job = make_job(Path(tmp), base="no-such-base")
        raises("lora.base.unknown", lambda: driver.train(job))
        raises("lora.base.unknown", lambda: driver.write_config(job))


def _same_job_same_config(driver: LoraTrainer) -> None:
    with tempfile.TemporaryDirectory() as tmp:
        job = make_job(Path(tmp))
        first = driver.write_config(job).read_text()
        assert driver.write_config(job).read_text() == first


TRAINER_CONTRACT = define_contract(
    "lora.trainer",
    TRAINER_SPEC_VERSION,
    [
        ContractCase(
            "train gives the LoRA file and its sha256 and reports progress to the total",
            _trains_and_reports_progress,
        ),
        ContractCase(
            "write_config writes a JSON or TOML file under the work dir", _writes_a_config_file
        ),
        ContractCase("an empty dataset raises lora.job.invalid", _refuses_an_empty_dataset),
        ContractCase("a bad step count raises lora.job.invalid", _refuses_a_bad_job),
        ContractCase("an unknown base raises lora.base.unknown", _refuses_an_unknown_base),
        ContractCase("the same job gives the same config", _same_job_same_config),
    ],
    cases_file=CASES / "trainer.cases.json",
)
