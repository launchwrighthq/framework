import sys
import tomllib
from pathlib import Path

import pytest
from launchwright.kernel import BootError
from launchwright.lora import (
    BaseTable,
    FakeTrainer,
    TrainerManager,
    TrainJob,
    toolkit_job,
)
from launchwright.lora.testing import make_job, raises

from ....support.trainers import BIN, musubi, toolkit


def test_toolkit_job_holds_the_base_options_the_network_and_the_options(tmp_path: Path) -> None:
    job = make_job(tmp_path, base="flux-dev")
    job = TrainJob(**{**job.__dict__, "alpha": 4, "options": {"sample": {"sample_every": 250}}})
    body = toolkit_job(job, BaseTable().get("flux-dev"), "cuda:1")
    assert body["job"] == "extension"
    assert body["config"]["name"] == "contract-style"
    process = body["config"]["process"][0]
    assert process["type"] == "sd_trainer"
    assert process["device"] == "cuda:1"
    assert process["model"] == {"arch": "flux", "quantize": True, "name_or_path": job.model}
    assert process["network"] == {"type": "lora", "linear": 8, "linear_alpha": 4}
    assert process["train"]["steps"] == 40
    assert process["train"]["lr"] == 1e-4
    assert process["trigger_word"] == "lwstyle"
    assert process["datasets"][0]["folder_path"] == str(job.dataset)
    assert process["training_folder"] == str(job.output_dir)
    assert process["sample"] == {"sample_every": 250}


@pytest.mark.parametrize(
    ("base", "scheduler"),
    [("sd15", "ddpm"), ("sdxl", "ddpm"), ("flux-dev", "flowmatch"), ("qwen-image", "flowmatch")],
)
def test_toolkit_job_trains_with_the_noise_scheduler_of_the_base(
    tmp_path: Path, base: str, scheduler: str
) -> None:
    body = toolkit_job(make_job(tmp_path, base=base), BaseTable().get(base))
    assert body["config"]["process"][0]["train"]["noise_scheduler"] == scheduler


def test_ai_toolkit_refuses_a_base_that_it_does_not_train(tmp_path: Path) -> None:
    job = make_job(tmp_path, base="hunyuan-video")
    error = raises("lora.base.unsupported", lambda: toolkit().train(job))
    assert error.context["trainers"] == ["musubi-tuner"]


def test_a_missing_trainer_binary_fails_boot_with_the_key() -> None:
    manager = TrainerManager(
        {
            "default": "ai-toolkit",
            "drivers": {"ai-toolkit": {"command": ["/no/such/python", "run.py"]}},
        }
    )
    with pytest.raises(BootError) as caught:
        manager.check_drivers()
    assert caught.value.key == "lora.trainer.drivers.ai-toolkit.command"


def test_the_manager_gives_its_base_table_to_each_trainer() -> None:
    bases = BaseTable.with_overrides(
        {"my-base": {"trainers": ["ai-toolkit"], "aiToolkit": {"arch": "sdxl"}}}
    )
    manager = TrainerManager({"default": "fake"}, bases)
    assert manager.driver().bases is bases  # type: ignore[attr-defined]


# musubi-tuner


def test_musubi_writes_the_dataset_toml(tmp_path: Path) -> None:
    job = make_job(tmp_path)
    config = tomllib.loads(musubi().write_config(job).read_text())
    assert config["general"]["resolution"] == [512, 512]
    assert config["general"]["caption_extension"] == ".txt"
    assert config["datasets"] == [
        {
            "image_directory": str(job.dataset),
            "cache_directory": str(job.work_dir / "cache"),
            "num_repeats": 1,
        }
    ]


def test_musubi_gives_wan_i2v_its_task_and_flag_and_the_options(tmp_path: Path) -> None:
    base = make_job(tmp_path, base="wan-2.2-i2v-a14b")
    job = TrainJob(
        **{
            **base.__dict__,
            "helpers": {"vae": "/m/vae.pth", "t5": "/m/t5.pth"},
            "options": {"fp8_base": True, "blocks_to_swap": 20, "offload": False},
        }
    )
    trainer = musubi()
    latents, text, train = trainer.commands(job, trainer.write_config(job))
    assert latents[-1] == "--i2v"
    assert latents[latents.index("--vae") + 1] == "/m/vae.pth"
    assert text[text.index("--t5") + 1] == "/m/t5.pth"
    assert train[:3] == [
        str(Path(sys.executable)),
        str(BIN / "musubi-tuner"),
        "musubi_tuner.wan_train_network",
    ]
    assert train[train.index("--task") + 1] == "i2v-A14B"
    assert train[train.index("--network_module") + 1] == "networks.lora_wan"
    assert train[-3:] == ["--fp8_base", "--blocks_to_swap", "20"]
    assert "--offload" not in train


def test_musubi_refuses_a_job_without_a_helper(tmp_path: Path) -> None:
    job = TrainJob(**{**make_job(tmp_path).__dict__, "helpers": {}})
    error = raises("lora.job.invalid", lambda: musubi().train(job))
    assert error.context["field"] == "helpers.vae"


def test_musubi_refuses_a_base_that_it_does_not_train(tmp_path: Path) -> None:
    raises("lora.base.unsupported", lambda: musubi().train(make_job(tmp_path, base="sdxl")))


def test_the_fake_gives_the_same_file_for_the_same_job(tmp_path: Path) -> None:
    first = FakeTrainer().train(make_job(tmp_path / "a"))
    second = FakeTrainer().train(make_job(tmp_path / "b"))
    other = FakeTrainer().train(make_job(tmp_path / "c", steps=41))
    assert first.sha256 != other.sha256
    assert first.path.read_bytes()[:13] == b"LW-FAKE-LORA\n"
    # The model path differs per folder, so compare two runs in one folder.
    again = FakeTrainer().train(make_job(tmp_path / "a"))
    assert again.sha256 == first.sha256
    assert second.size > 0


def test_the_fake_trains_every_base_of_the_table(tmp_path: Path) -> None:
    trainer = FakeTrainer()
    for i, key in enumerate(BaseTable().keys()):
        assert trainer.train(make_job(tmp_path / str(i), base=key, steps=3)).steps == 3
    assert len(trainer.runs) == len(BaseTable().keys())
