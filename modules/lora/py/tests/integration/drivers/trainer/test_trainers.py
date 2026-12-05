"""The trainer drivers on stub scripts in real child processes."""

import json
from pathlib import Path

import pytest
from launchwright.kernel.testing import contract_tests
from launchwright.lora import AiToolkitTrainer, MusubiTunerTrainer, TrainProgress
from launchwright.lora.testing import TRAINER_CONTRACT, make_job, raises

from ....support.trainers import calls, musubi, stub_command, toolkit

# The lora.trainer contract on the stub drivers. They start a process, so they run here and the
# fake runs in tests/contract/test_trainer.py.
test_ai_toolkit_stub = contract_tests(
    TRAINER_CONTRACT, lambda: AiToolkitTrainer({"command": stub_command("ai-toolkit")})
)
test_musubi_tuner_stub = contract_tests(
    TRAINER_CONTRACT, lambda: MusubiTunerTrainer({"command": stub_command("musubi-tuner")})
)


def test_ai_toolkit_runs_the_command_with_the_config_path(tmp_path: Path) -> None:
    log = tmp_path / "calls.jsonl"
    trainer = toolkit(env={"LW_STUB_CALLS": str(log)})
    job = make_job(tmp_path)
    result = trainer.train(job)
    [argv] = calls(log)
    assert argv == [str(result.config)]
    assert result.config == job.work_dir / "config" / "contract-style.json"
    assert result.path == job.work_dir / "output" / "contract-style" / "contract-style.safetensors"
    assert "Running job: contract-style" in result.log.read_text()


def test_a_failed_run_raises_with_the_exit_code_and_the_log_tail(tmp_path: Path) -> None:
    job = make_job(tmp_path)
    readings: list[TrainProgress] = []
    error = raises("lora.trainer.failed", lambda: toolkit("fail").train(job, readings.append))
    assert error.context["exit_code"] == 1
    assert any("CUDA out of memory" in line for line in error.context["tail"])
    assert readings
    assert readings[-1].step <= 20
    assert not (job.output_dir / "contract-style").exists()


def test_a_run_without_an_output_file_raises(tmp_path: Path) -> None:
    raises("lora.trainer.output", lambda: toolkit("no-output").train(make_job(tmp_path)))


def test_a_run_past_the_timeout_is_stopped(tmp_path: Path) -> None:
    trainer = toolkit("sleep", timeoutSeconds=1, stopGraceSeconds=1)
    error = raises("lora.trainer.timeout", lambda: trainer.train(make_job(tmp_path)))
    assert error.context["trainer"] == "ai-toolkit"


def test_a_callback_error_stops_the_run_and_is_raised_again(tmp_path: Path) -> None:
    class Cancelled(Exception):
        pass

    def cancel(reading: TrainProgress) -> None:
        if reading.step >= 10:
            raise Cancelled

    job = make_job(tmp_path)
    with pytest.raises(Cancelled):
        toolkit().train(job, cancel)


def test_the_trainer_gets_only_the_inherited_names_and_its_env(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("LW_TEST_DATABASE_SECRET", "postgresql://u:p@db/x")
    monkeypatch.setenv("HF_HOME", str(tmp_path / "hf"))
    job = make_job(tmp_path)
    toolkit("env", env={"HF_HUB_OFFLINE": "1"}).train(job)
    names = json.loads((job.output_dir / "env.json").read_text())
    assert "LW_TEST_DATABASE_SECRET" not in names
    assert {"PATH", "HF_HOME", "HF_HUB_OFFLINE"} <= set(names)


def test_musubi_runs_the_latent_cache_the_text_cache_and_the_training(tmp_path: Path) -> None:
    log = tmp_path / "calls.jsonl"
    job = make_job(tmp_path)
    result = musubi(env={"LW_STUB_CALLS": str(log)}).train(job)
    latents, text, train = calls(log)
    config = str(job.work_dir / "config" / "dataset.toml")
    assert latents == [
        "musubi_tuner.qwen_image_cache_latents",
        "--dataset_config",
        config,
        "--vae",
        "/models/vae.safetensors",
    ]
    assert text[:3] == [
        "musubi_tuner.qwen_image_cache_text_encoder_outputs",
        "--dataset_config",
        config,
    ]
    assert text[3:] == ["--text_encoder", "/models/te.safetensors", "--batch_size", "16"]
    assert train[0] == "musubi_tuner.qwen_image_train_network"
    assert train[train.index("--dit") + 1] == job.model
    assert train[train.index("--network_module") + 1] == "networks.lora_qwen_image"
    assert train[train.index("--network_dim") + 1] == "8"
    assert train[train.index("--max_train_steps") + 1] == "40"
    assert train[train.index("--output_name") + 1] == "contract-style"
    assert "--task" not in train
    assert result.path == job.work_dir / "output" / "contract-style.safetensors"
    assert result.final_loss is not None
    assert result.final_loss < 0.0912


def test_a_failed_cache_step_stops_before_the_training(tmp_path: Path) -> None:
    log = tmp_path / "calls.jsonl"
    error = raises(
        "lora.trainer.failed",
        lambda: musubi("fail-cache", env={"LW_STUB_CALLS": str(log)}).train(make_job(tmp_path)),
    )
    assert len(calls(log)) == 1
    assert any("vae.safetensors" in line for line in error.context["tail"])


def test_a_failed_musubi_training_raises(tmp_path: Path) -> None:
    error = raises("lora.trainer.failed", lambda: musubi("fail").train(make_job(tmp_path)))
    assert any("illegal memory access" in line for line in error.context["tail"])


# fake
