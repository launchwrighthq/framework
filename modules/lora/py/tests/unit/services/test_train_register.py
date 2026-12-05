import hashlib
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

import pytest
from launchwright.gpu import HttpBrokerClient
from launchwright.gpu.broker import CallRequest, ObjectRef
from launchwright.gpu.testing import FakeStorageUrls, broker_client
from launchwright.kernel import LaunchwrightError
from launchwright.lora import (
    SYSTEM_TENANT_ID,
    TrainCall,
    TrainCallRegistrar,
    TrainerManager,
    TrainSummary,
    run_typed_train_call,
    train_call,
    train_request,
)

from ...support.broker import BrokerRig, FakeUrls, open_broker, staged_dataset
from ...support.training import T1, Registry

LORA = b"LW-FAKE-LORA\nweights"
SLOT = "calls/lora.train/c1/out"


def ref(key: str, body: bytes) -> dict[str, Any]:
    return {"key": key, "sha256": hashlib.sha256(body).hexdigest(), "size": len(body)}


def summary_body(lora: bytes = LORA, size: int = len(LORA)) -> bytes:
    sha256 = hashlib.sha256(lora).hexdigest()
    summary = TrainSummary(trainer="fake", steps=40, final_loss=0.5, sha256=sha256, size=size)
    return summary.model_dump_json(by_alias=True).encode()


def written(rig: BrokerRig, summary: bytes) -> list[dict[str, Any]]:
    """Put the LoRA and ``summary`` in the slots, as a host does, and give the outputs."""
    rig.store.put(f"{SLOT}/0", LORA)
    rig.store.put(f"{SLOT}/1", summary)
    return [ref(f"{SLOT}/0", LORA), ref(f"{SLOT}/1", summary)]


def call_of(rig: BrokerRig, root: Path) -> TrainCall:
    data = staged_dataset(root, rig.store)
    return train_call(data, name="brand-style", base="flux-dev", model="/w", rank=8, steps=40)


async def test_registers_a_pending_row_at_the_catalog_key(tmp_path: Path) -> None:
    rig = await open_broker()
    registry = Registry()
    call = call_of(rig, tmp_path)
    outputs = written(rig, summary_body())
    record = await TrainCallRegistrar(rig.storage, registry).register(
        call, outputs, tenant_id=T1, owner_kind="tenant", created_by="u1", meta={"job": "j1"}
    )
    key = f"{T1}/lora/{outputs[0]['sha256']}.safetensors"
    assert rig.store.get(key) == LORA
    assert (record.storage_key, record.sha256, record.size_bytes) == (
        key,
        outputs[0]["sha256"],
        len(LORA),
    )
    assert (record.name, record.base_model, record.trainer) == ("brand-style", "flux-dev", "fake")
    assert record.trigger_words == ("lwstyle",)
    assert record.review_status == "pending"
    assert registry.calls[0]["meta"] == {
        "steps": 40,
        "finalLoss": 0.5,
        "rank": 8,
        "alpha": 8,
        "learningRate": call.learning_rate,
        "resolution": call.resolution,
        "seed": call.seed,
        "job": "j1",
    }


async def test_registers_a_system_lora_under_the_system_tenant(tmp_path: Path) -> None:
    rig = await open_broker()
    registry = Registry()
    outputs = written(rig, summary_body())
    record = await TrainCallRegistrar(rig.storage, registry).register(
        call_of(rig, tmp_path), outputs, tenant_id=T1, owner_kind="system", created_by="u1"
    )
    assert record.tenant_id == SYSTEM_TENANT_ID
    assert record.storage_key.startswith(f"{SYSTEM_TENANT_ID}/lora/")


@pytest.mark.parametrize(
    ("summary", "change", "reason"),
    [
        (summary_body(lora=b"another file"), {}, "names another LoRA file"),
        (summary_body(), {1: {"size": 1}}, "summary is missing or differs"),
        (summary_body(size=len(LORA) + 1), {0: {"size": len(LORA) + 1}}, "another size"),
        (b"{}", {}, "not a training summary"),
    ],
    ids=["other lora", "summary size", "lora size", "no summary"],
)
async def test_refuses_outputs_that_do_not_match_and_registers_nothing(
    tmp_path: Path, summary: bytes, change: dict[int, dict[str, int]], reason: str
) -> None:
    rig = await open_broker()
    registry = Registry()
    outputs = written(rig, summary)
    for index, fields in change.items():
        outputs[index] = {**outputs[index], **fields}
    with pytest.raises(LaunchwrightError, match=reason) as caught:
        await TrainCallRegistrar(rig.storage, registry).register(
            call_of(rig, tmp_path), outputs, tenant_id=T1, owner_kind="tenant", created_by="u1"
        )
    assert caught.value.code == "lora.call.output"
    assert registry.calls == []


async def test_refuses_a_done_with_one_output(tmp_path: Path) -> None:
    rig = await open_broker()
    outputs = written(rig, summary_body())[:1]
    with pytest.raises(LaunchwrightError, match="two outputs") as caught:
        await TrainCallRegistrar(rig.storage, Registry()).register(
            call_of(rig, tmp_path), outputs, tenant_id=T1, owner_kind="tenant", created_by="u1"
        )
    assert caught.value.code == "lora.call.output"


async def trained(rig: BrokerRig, call: TrainCall, work_dir: Path) -> str:
    """Claim the live call as the host, train it and end it with ``done``. Give the call id."""
    [claim] = await rig.broker.claim(rig.token, None, 1)
    urls = FakeUrls(rig.store)
    outputs = await run_typed_train_call(
        claim,
        trainers=TrainerManager({"default": "fake"}),
        work_dir=work_dir,
        get=urls.get,
        put=urls.put,
    )
    refs = [ObjectRef.model_validate(output) for output in outputs]
    await rig.broker.done(rig.token, claim.id, claim.service, 3.0, outputs=refs)
    return claim.id


async def test_registers_the_lora_of_a_call_that_the_broker_ended(tmp_path: Path) -> None:
    rig = await open_broker()
    call = call_of(rig, tmp_path)
    request = CallRequest.model_validate(train_request(call))
    submitted = await rig.calls.submit(request, tenant_id=T1)
    call_id = await trained(rig, call, tmp_path / "host")
    assert call_id == submitted.call_id
    job = rig.queue.jobs[call_id]
    assert job.state == "succeeded"
    assert job.result is not None
    registry = Registry()
    record = await TrainCallRegistrar(rig.storage, registry).register(
        call, job.result["outputs"], tenant_id=T1, owner_kind="tenant", created_by="u1"
    )
    lora = job.result["outputs"][0]
    assert rig.store.get(record.storage_key) == rig.store.get(lora["key"])
    assert (record.sha256, record.size_bytes) == (lora["sha256"], lora["size"])
    assert record.trainer == "fake"


@pytest.fixture
async def over_http() -> AsyncIterator[tuple[BrokerRig, HttpBrokerClient, FakeStorageUrls]]:
    """A broker rig and a host client on its HTTP app, with the fake store behind the URLs."""
    rig = await open_broker()
    urls = FakeStorageUrls(rig.store)
    client = broker_client(rig.broker, rig.token, urls)
    yield rig, client, urls
    await client.close()


async def test_registers_the_lora_that_a_host_trained_over_the_broker_http_app(
    over_http: tuple[BrokerRig, HttpBrokerClient, FakeStorageUrls], tmp_path: Path
) -> None:
    rig, client, urls = over_http
    call = call_of(rig, tmp_path)
    request = CallRequest.model_validate(train_request(call))
    submitted = await rig.calls.submit(request, tenant_id=T1)
    [claim] = await client.claim()
    outputs = await run_typed_train_call(
        claim,
        trainers=TrainerManager({"default": "fake"}),
        work_dir=tmp_path / "host",
        get=client.get_object,
        put=client.put_object,
    )
    refs = [ObjectRef.model_validate(output) for output in outputs]
    await client.done(claim.id, claim.service, 3.0, outputs=refs)
    job = rig.queue.jobs[claim.id]
    assert (claim.id, job.state, job.result) == (
        submitted.call_id,
        "succeeded",
        {"digest": request.digest, "outputs": outputs},
    )
    assert urls.puts == [slot.key for slot in claim.outputs[:2]]
    assert (urls.gets, urls.authorized) == ([image.key for image in claim.inputs], 0)
    record = await TrainCallRegistrar(rig.storage, Registry()).register(
        call, outputs, tenant_id=T1, owner_kind="tenant", created_by="u1"
    )
    lora = outputs[0]
    assert rig.store.get(record.storage_key) == rig.store.get(lora["key"])
    assert (record.sha256, record.size_bytes, record.trainer) == (
        lora["sha256"],
        lora["size"],
        "fake",
    )


async def test_refuses_a_lora_slot_that_changed_after_done(tmp_path: Path) -> None:
    rig = await open_broker()
    call = call_of(rig, tmp_path)
    await rig.calls.submit(CallRequest.model_validate(train_request(call)), tenant_id=T1)
    call_id = await trained(rig, call, tmp_path / "host")
    result = rig.queue.jobs[call_id].result
    assert result is not None
    lora = result["outputs"][0]
    trained_body = rig.store.get(lora["key"])
    assert trained_body is not None
    rig.store.put(lora["key"], bytes(len(trained_body)))
    registry = Registry()
    with pytest.raises(LaunchwrightError, match="differs from its sha256") as caught:
        await TrainCallRegistrar(rig.storage, registry).register(
            call, result["outputs"], tenant_id=T1, owner_kind="tenant", created_by="u1"
        )
    assert caught.value.code == "lora.call.output"
    assert registry.calls == []
    assert rig.store.get(f"{T1}/lora/{lora['sha256']}.safetensors") is None


async def test_replaces_a_catalog_key_that_holds_other_bytes(tmp_path: Path) -> None:
    rig = await open_broker()
    outputs = written(rig, summary_body())
    key = f"{T1}/lora/{outputs[0]['sha256']}.safetensors"
    rig.store.put(key, bytes(len(LORA)))
    record = await TrainCallRegistrar(rig.storage, Registry()).register(
        call_of(rig, tmp_path), outputs, tenant_id=T1, owner_kind="tenant", created_by="u1"
    )
    assert record.storage_key == key
    assert rig.store.get(key) == LORA


async def test_shares_one_live_call_between_two_submits(tmp_path: Path) -> None:
    rig = await open_broker()
    request = CallRequest.model_validate(train_request(call_of(rig, tmp_path)))
    first = await rig.calls.submit(request, tenant_id=T1)
    second = await rig.calls.submit(request, tenant_id=T1)
    assert first.call_id == second.call_id
    assert list(rig.queue.jobs) == [first.call_id]


async def test_reuses_the_checked_outputs_of_an_ended_call(tmp_path: Path) -> None:
    rig = await open_broker()
    call = call_of(rig, tmp_path)
    request = CallRequest.model_validate(train_request(call))
    await rig.calls.submit(request, tenant_id=T1)
    call_id = await trained(rig, call, tmp_path / "host")
    again = await rig.calls.submit(request, tenant_id=T1)
    assert again.reused
    result = rig.queue.jobs[call_id].result
    assert result is not None
    assert [output.model_dump() for output in again.outputs] == result["outputs"]
    record = await TrainCallRegistrar(rig.storage, Registry()).register(
        call,
        [output.model_dump() for output in again.outputs],
        tenant_id=T1,
        owner_kind="tenant",
        created_by="u1",
    )
    assert record.sha256 == result["outputs"][0]["sha256"]
