import sys
from pathlib import Path
from typing import Any

import pytest
from launchwright.db import DbProvider
from launchwright.kernel import BootError, make_container
from launchwright.lora import (
    AiToolkitTrainer,
    BaseTable,
    LoraCatalog,
    LoraProvider,
    LoraTraining,
    TrainerManager,
)
from launchwright.storage import StorageProvider

DB = {"url": "postgresql://u:p@127.0.0.1:1/x"}
STORAGE = {"default": "fake"}
STUB = str(Path(__file__).resolve().parents[1] / "support" / "bin" / "ai-toolkit")


def boot_error(lora: dict[str, Any]) -> BootError:
    with pytest.raises(BootError) as caught:
        make_container(
            [DbProvider(), StorageProvider(), LoraProvider()],
            {"db": DB, "storage": STORAGE, "lora": lora},
            env_file=".env.production",
        )
    return caught.value


def test_missing_providers_fail_boot() -> None:
    with pytest.raises(BootError) as caught:
        make_container([DbProvider(), LoraProvider()], {"db": DB})
    assert caught.value.code == "kernel.provider.missing"
    assert caught.value.module == "lora"
    assert caught.value.context == {"requires": "storage"}


def test_a_bad_key_fails_boot_and_names_it() -> None:
    error = boot_error({"table": ""})
    assert error.key == "lora.table"
    assert ".env.production" in str(error)


def test_a_missing_trainer_binary_fails_boot_and_names_the_key() -> None:
    error = boot_error(
        {
            "trainer": {
                "default": "ai-toolkit",
                "drivers": {"ai-toolkit": {"command": ["/no/python"]}},
            }
        }
    )
    assert error.code == "kernel.driver.config"
    assert error.key == "lora.trainer.drivers.ai-toolkit.command"
    assert error.module == "lora"


def test_an_unknown_default_trainer_fails_boot() -> None:
    error = boot_error({"trainer": {"default": "kohya"}})
    assert error.code == "kernel.driver.unknown"
    assert error.key == "lora.trainer.default"


def test_a_bad_base_entry_fails_boot_and_names_it() -> None:
    error = boot_error({"bases": {"ltx": {"trainers": ["kohya"]}}})
    assert error.code == "lora.base.invalid"
    assert error.key == "lora.bases.ltx"


async def test_provides_the_catalog_the_trainers_and_the_training() -> None:
    container = make_container(
        [DbProvider(), StorageProvider(), LoraProvider()],
        {
            "db": DB,
            "storage": STORAGE,
            "lora": {
                "table": "lora_catalog",
                "maxLimit": 20,
                "trainer": {
                    "default": "ai-toolkit",
                    "drivers": {
                        "ai-toolkit": {"command": [sys.executable, STUB], "timeoutSeconds": 600}
                    },
                },
                "storage": {"prefix": "loras"},
                "bases": {"chroma": {"trainers": ["ai-toolkit"], "aiToolkit": {"arch": "chroma"}}},
            },
        },
    )
    catalog = await container.get(LoraCatalog)
    assert catalog.table.name == "lora_catalog"
    assert catalog.max_limit == 20
    trainers = await container.get(TrainerManager)
    assert isinstance(trainers.driver(), AiToolkitTrainer)
    assert (await container.get(BaseTable)).trainers_for("chroma") == ["ai-toolkit"]
    training = await container.get(LoraTraining)
    assert training.storage_key("t1", "a" * 64) == f"t1/loras/{'a' * 64}.safetensors"
    await container.close()
