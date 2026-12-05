import hashlib
from pathlib import Path
from typing import Any

import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.lora import (
    SYSTEM_TENANT_ID,
    LoraStorageSettings,
    LoraTraining,
    TrainerManager,
    TrainProgress,
)
from launchwright.lora.testing import make_job

from ...support.training import Registry, storage

T1 = "0190f0f0-0000-7000-8000-000000000001"


async def test_train_uploads_the_file_and_registers_a_pending_row(tmp_path: Path) -> None:
    store = storage()
    registry = Registry()
    training = LoraTraining(TrainerManager({"default": "fake"}), store, registry)
    readings: list[TrainProgress] = []
    trained = await training.train(
        make_job(tmp_path),
        tenant_id=T1,
        owner_kind="tenant",
        created_by="u1",
        on_progress=readings.append,
    )
    result = trained.result
    key = f"{T1}/lora/{result.sha256}.safetensors"
    stored = store.driver().get(key)
    assert stored is not None
    assert hashlib.sha256(stored).hexdigest() == result.sha256
    assert trained.record.storage_key == key
    assert trained.record.review_status == "pending"
    assert trained.record.trainer == "fake"
    assert trained.record.size_bytes == result.size
    assert registry.calls[0]["meta"]["steps"] == 40
    assert registry.calls[0]["meta"]["rank"] == 8
    assert readings[-1].step == 40


async def test_a_system_lora_goes_under_the_system_tenant_and_a_template_names_the_key(
    tmp_path: Path,
) -> None:
    store = storage(
        **{
            "lora.file": {
                "template": "{tenant}/{module}/{id}/lora.safetensors",
                "visibility": "private",
            }
        }
    )
    registry = Registry()
    training = LoraTraining(
        TrainerManager({"default": "fake"}),
        store,
        registry,
        LoraStorageSettings(template="lora.file"),
    )
    trained = await training.train(
        make_job(tmp_path), tenant_id=T1, owner_kind="system", created_by="seed"
    )
    assert registry.calls[0]["tenant_id"] == SYSTEM_TENANT_ID
    assert (
        trained.record.storage_key
        == f"{SYSTEM_TENANT_ID}/lora/{trained.result.sha256}/lora.safetensors"
    )


async def test_train_checks_the_base_before_the_run(tmp_path: Path) -> None:
    trainers = TrainerManager(
        {"default": "fake", "drivers": {"fake": {}}},
    )
    registry = Registry()
    training = LoraTraining(trainers, storage(), registry)
    job = make_job(tmp_path, base="no-such-base")
    with pytest.raises(LaunchwrightError) as caught:
        await training.train(job, tenant_id=T1, owner_kind="tenant", created_by="u1")
    assert caught.value.code == "lora.base.unknown"
    assert not registry.calls


async def test_a_failed_upload_raises_and_registers_nothing(tmp_path: Path) -> None:
    class Broken:
        name = "broken"

        def put(self, *_args: Any, **_kwargs: Any) -> None:
            raise OSError("disk full")

    store = storage()
    store.extend("broken", lambda _cfg: Broken())  # type: ignore[arg-type,return-value]
    registry = Registry()
    training = LoraTraining(
        TrainerManager({"default": "fake"}), store, registry, LoraStorageSettings(driver="broken")
    )
    with pytest.raises(LaunchwrightError) as caught:
        await training.train(make_job(tmp_path), tenant_id=T1, owner_kind="tenant", created_by="u1")
    assert caught.value.code == "lora.storage.put"
    assert not registry.calls
