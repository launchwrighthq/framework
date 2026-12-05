import sys
from collections.abc import Awaitable, Callable
from pathlib import Path

import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.lora import (
    Dataset,
    DatasetImage,
    TrainerManager,
    TrainProgress,
    build_dataset,
    run_train_call,
    stage_dataset,
    train_call,
)
from launchwright.lora.testing import PNG
from launchwright.storage import StorageDriver, StorageManager


def staged(root: Path) -> tuple[Dataset, StorageDriver]:
    images = [DatasetImage(PNG + bytes([i]), f"picture {i}") for i in range(4)]
    data = build_dataset(images, "lwstyle", root / "control")
    store = StorageManager({"default": "fake"}).driver()
    stage_dataset(data, store, "weights")
    return data, store


def fetcher(store: StorageDriver) -> Callable[[str], Awaitable[bytes]]:
    async def fetch(sha256: str) -> bytes:
        body = store.get(f"weights/sha256/{sha256}")
        assert body is not None
        return body

    return fetch


async def test_runs_the_trainer_on_the_fetched_dataset(tmp_path: Path) -> None:
    data, store = staged(tmp_path)
    payload = train_call(
        data, name="brand-style", base="flux-dev", model="/weights/flux", steps=40
    ).model_dump(mode="json")
    readings: list[TrainProgress] = []
    result = await run_train_call(
        payload,
        trainers=TrainerManager({"default": "fake"}),
        work_dir=tmp_path / "call-1",
        fetch=fetcher(store),
        on_progress=readings.append,
    )
    host_set = tmp_path / "call-1" / "dataset"
    assert sorted(p.name for p in host_set.iterdir() if p.suffix == ".txt") == [
        e.image.with_suffix(".txt").name for e in data.entries
    ]
    assert (host_set / "002.txt").read_text() == "lwstyle, picture 1\n"
    assert result.trainer == "fake"
    assert result.steps == 40
    assert readings[-1].step == 40


async def test_refuses_a_fetched_image_whose_sha256_differs(tmp_path: Path) -> None:
    data, _ = staged(tmp_path)
    payload = train_call(data, name="s", base="flux-dev", model="/m").model_dump(mode="json")

    async def wrong(sha256: str) -> bytes:
        return PNG

    trainers = TrainerManager({"default": "fake"})
    with pytest.raises(LaunchwrightError, match="does not match its sha256") as caught:
        await run_train_call(payload, trainers=trainers, work_dir=tmp_path / "c", fetch=wrong)
    assert caught.value.code == "lora.call.blob"


async def test_refuses_a_work_folder_that_is_not_empty(tmp_path: Path) -> None:
    data, store = staged(tmp_path)
    payload = train_call(data, name="s", base="flux-dev", model="/m").model_dump(mode="json")
    (tmp_path / "c").mkdir()
    (tmp_path / "c" / "left.txt").write_text("x")
    trainers = TrainerManager({"default": "fake"})
    with pytest.raises(LaunchwrightError, match="must be empty") as caught:
        await run_train_call(
            payload, trainers=trainers, work_dir=tmp_path / "c", fetch=fetcher(store)
        )
    assert caught.value.code == "lora.call.work_dir"


async def test_refuses_a_payload_that_is_not_a_train_call(tmp_path: Path) -> None:
    _, store = staged(tmp_path)
    trainers = TrainerManager({"default": "fake"})
    with pytest.raises(LaunchwrightError, match="not valid") as caught:
        await run_train_call(
            {"name": "s"}, trainers=trainers, work_dir=tmp_path / "c", fetch=fetcher(store)
        )
    assert caught.value.code == "lora.call.invalid"


async def test_refuses_an_unsupported_base_before_any_fetch(tmp_path: Path) -> None:
    data, _ = staged(tmp_path)
    payload = train_call(
        data, name="s", base="hunyuan-video", model="/m", trainer="ai-toolkit"
    ).model_dump(mode="json")
    fetched: list[str] = []

    async def fetch(sha256: str) -> bytes:
        fetched.append(sha256)
        return PNG

    trainers = TrainerManager(
        {"default": "fake", "drivers": {"ai-toolkit": {"command": [sys.executable, "run.py"]}}}
    )
    with pytest.raises(LaunchwrightError, match="does not train") as caught:
        await run_train_call(payload, trainers=trainers, work_dir=tmp_path / "c", fetch=fetch)
    assert caught.value.code == "lora.base.unsupported"
    assert fetched == []
    assert not (tmp_path / "c").exists()


async def test_refuses_a_fetched_image_whose_size_differs(tmp_path: Path) -> None:
    data, store = staged(tmp_path)
    payload = train_call(data, name="s", base="flux-dev", model="/m").model_dump(mode="json")
    payload["images"][0]["size"] += 1
    trainers = TrainerManager({"default": "fake"})
    with pytest.raises(LaunchwrightError, match="does not match its sha256") as caught:
        await run_train_call(
            payload, trainers=trainers, work_dir=tmp_path / "c", fetch=fetcher(store)
        )
    assert caught.value.code == "lora.call.blob"
    assert caught.value.context["got"] == caught.value.context["size"] - 1
