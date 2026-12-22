import json
from pathlib import Path

import pytest
from launchwright.lora import (
    TRAIN_SERVICE,
    TRAIN_VERSION,
    Dataset,
    DatasetImage,
    build_dataset,
    parse_call,
    stage_dataset,
    submit_train_call,
    train_call,
    train_request,
)
from launchwright.lora.testing import PNG, raises
from launchwright.queue import FakeQueueDriver, job_dedupe_key
from launchwright.storage import StorageManager

T1 = "0190f0f0-0000-7000-8000-000000000001"
T2 = "0190f0f0-0000-7000-8000-000000000002"


def dataset(root: Path, count: int = 4) -> Dataset:
    images = [DatasetImage(PNG + bytes([i]), f"picture {i}") for i in range(count)]
    return build_dataset(images, "lwstyle", root / "set")


def test_train_call_names_each_image_by_sha256_with_its_caption(tmp_path: Path) -> None:
    data = dataset(tmp_path)
    call = train_call(data, name="brand-style", base="flux-dev", model="/weights/flux", steps=50)
    assert [i.sha256 for i in call.images] == [e.sha256 for e in data.entries]
    assert call.images[2].caption == "lwstyle, picture 2"
    assert call.images[0].format == "png"
    assert call.images[0].size == len(PNG) + 1
    assert call.steps == 50


def test_parse_call_refuses_a_caption_without_the_trigger_word(tmp_path: Path) -> None:
    payload = train_call(dataset(tmp_path), name="s", base="flux-dev", model="/m").model_dump()
    payload["images"][1]["caption"] = "picture, lwstyle"
    raises("lora.call.invalid", lambda: parse_call(payload))


@pytest.mark.parametrize("count", [3, 51])
def test_parse_call_refuses_a_count_outside_four_to_fifty(tmp_path: Path, count: int) -> None:
    payload = train_call(dataset(tmp_path), name="s", base="flux-dev", model="/m").model_dump()
    image = payload["images"][0]
    payload["images"] = [{**image, "sha256": f"{i:064x}"} for i in range(count)]
    raises("lora.call.invalid", lambda: parse_call(payload))


def test_parse_call_refuses_two_images_with_one_sha256(tmp_path: Path) -> None:
    payload = train_call(dataset(tmp_path), name="s", base="flux-dev", model="/m").model_dump()
    payload["images"][3]["sha256"] = payload["images"][0]["sha256"]
    raises("lora.call.invalid", lambda: parse_call(payload))


def test_stage_dataset_puts_each_image_once_at_its_sha256_key(tmp_path: Path) -> None:
    data = dataset(tmp_path)
    store = StorageManager({"default": "fake"}).driver()
    written = stage_dataset(data, store, "weights")
    assert written == [f"weights/sha256/{e.sha256}" for e in data.entries]
    assert store.get(written[1]) == data.entries[1].image.read_bytes()
    assert stage_dataset(data, store, "weights") == []


async def test_submit_enqueues_one_job_for_the_same_payload(tmp_path: Path) -> None:
    call = train_call(dataset(tmp_path), name="s", base="flux-dev", model="/m")
    queue = FakeQueueDriver()
    first = await submit_train_call(queue, call, tenant_id=T1)
    second = await submit_train_call(queue, call, tenant_id=T1)
    assert first == second
    assert list(queue.jobs) == [first]
    job = queue.jobs[first].job
    assert job.kind == TRAIN_SERVICE
    assert job.tenant_id == T1
    assert job.dedupe_key == job_dedupe_key(T1, f"{TRAIN_SERVICE}:{call.digest()}")
    assert job.max_attempts == 3
    assert parse_call(json.loads(json.dumps(job.payload))) == call


async def test_submit_gives_each_tenant_its_own_job(tmp_path: Path) -> None:
    call = train_call(dataset(tmp_path), name="s", base="flux-dev", model="/m")
    queue = FakeQueueDriver()
    ids = {await submit_train_call(queue, call, tenant_id=tenant) for tenant in (T1, T2, None)}
    assert len(ids) == 3


async def test_submit_gives_the_job_to_the_machines_of_an_affinity(tmp_path: Path) -> None:
    call = train_call(dataset(tmp_path), name="s", base="flux-dev", model="/m")
    queue = FakeQueueDriver()
    job = await submit_train_call(queue, call, tenant_id=T1, affinity="gpu.group:training")
    assert queue.jobs[job].job.affinity == "gpu.group:training"


async def test_submit_enqueues_a_second_job_for_another_payload(tmp_path: Path) -> None:
    data = dataset(tmp_path)
    queue = FakeQueueDriver()
    first = await submit_train_call(
        queue, train_call(data, name="s", base="flux-dev", model="/m"), tenant_id=T1
    )
    second = await submit_train_call(
        queue, train_call(data, name="s", base="flux-dev", model="/m", steps=9), tenant_id=T1
    )
    assert first != second


def test_train_request_names_each_staged_image_as_an_input_in_order(tmp_path: Path) -> None:
    data = dataset(tmp_path)
    call = train_call(data, name="s", base="flux-dev", model="/m")
    request = train_request(call, "blobs")
    assert request["service"] == TRAIN_SERVICE
    assert request["version"] == TRAIN_VERSION
    assert request["inputs"] == [
        {"key": f"blobs/sha256/{e.sha256}", "sha256": e.sha256, "size": e.size}
        for e in data.entries
    ]
    assert parse_call(request["params"]) == call
