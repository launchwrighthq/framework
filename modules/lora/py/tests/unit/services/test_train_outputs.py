import hashlib
import json
import sys
from pathlib import Path

import pytest
from launchwright.gpu.broker import Call, CallRequest
from launchwright.kernel import LaunchwrightError
from launchwright.lora import (
    TrainerManager,
    run_typed_train_call,
    train_call,
    train_request,
)

from ...support.broker import BrokerRig, FakeUrls, open_broker, staged_dataset


async def claimed(rig: BrokerRig, root: Path, **fields: object) -> Call:
    """Submit the call of a staged dataset and claim it as the host."""
    data = staged_dataset(root, rig.store)
    call = train_call(data, name="brand-style", model="/weights/flux", **fields)
    await rig.calls.submit(CallRequest.model_validate(train_request(call)))
    [claim] = await rig.broker.claim(rig.token, None, 1)
    return claim


async def test_writes_the_lora_and_the_summary_to_the_first_two_slots(tmp_path: Path) -> None:
    rig = await open_broker()
    call = await claimed(rig, tmp_path, base="flux-dev", steps=40)
    urls = FakeUrls(rig.store)
    outputs = await run_typed_train_call(
        call,
        trainers=TrainerManager({"default": "fake"}),
        work_dir=tmp_path / "call",
        get=urls.get,
        put=urls.put,
    )
    lora_key, summary_key = call.outputs[0].key, call.outputs[1].key
    assert urls.puts == [lora_key, summary_key]
    assert urls.gets == [source.key for source in call.inputs]
    lora = rig.store.get(lora_key)
    summary = rig.store.get(summary_key)
    assert lora is not None
    assert summary is not None
    assert outputs == [
        {"key": lora_key, "sha256": hashlib.sha256(lora).hexdigest(), "size": len(lora)},
        {"key": summary_key, "sha256": hashlib.sha256(summary).hexdigest(), "size": len(summary)},
    ]
    facts = json.loads(summary)
    assert isinstance(facts.pop("finalLoss"), float)
    assert facts == {
        "trainer": "fake",
        "steps": 40,
        "sha256": hashlib.sha256(lora).hexdigest(),
        "size": len(lora),
    }


async def test_refuses_an_unsupported_base_before_any_get_or_put(tmp_path: Path) -> None:
    rig = await open_broker()
    call = await claimed(rig, tmp_path, base="hunyuan-video", trainer="ai-toolkit")
    urls = FakeUrls(rig.store)
    trainers = TrainerManager(
        {"default": "fake", "drivers": {"ai-toolkit": {"command": [sys.executable, "run.py"]}}}
    )
    with pytest.raises(LaunchwrightError, match="does not train") as caught:
        await run_typed_train_call(
            call, trainers=trainers, work_dir=tmp_path / "c", get=urls.get, put=urls.put
        )
    assert caught.value.code == "lora.base.unsupported"
    assert (urls.gets, urls.puts) == ([], [])


async def test_refuses_a_call_with_one_output_slot_before_any_get(tmp_path: Path) -> None:
    rig = await open_broker()
    call = await claimed(rig, tmp_path, base="flux-dev")
    one_slot = call.model_copy(update={"outputs": call.outputs[:1]})
    urls = FakeUrls(rig.store)
    trainers = TrainerManager({"default": "fake"})
    with pytest.raises(LaunchwrightError, match="two output slots") as caught:
        await run_typed_train_call(
            one_slot, trainers=trainers, work_dir=tmp_path / "c", get=urls.get, put=urls.put
        )
    assert caught.value.code == "lora.call.slots"
    assert urls.gets == []


async def test_refuses_an_image_that_has_no_input_before_any_get(tmp_path: Path) -> None:
    rig = await open_broker()
    call = await claimed(rig, tmp_path, base="flux-dev")
    short = call.model_copy(update={"inputs": call.inputs[1:]})
    urls = FakeUrls(rig.store)
    trainers = TrainerManager({"default": "fake"})
    with pytest.raises(LaunchwrightError, match="no input for an image") as caught:
        await run_typed_train_call(
            short, trainers=trainers, work_dir=tmp_path / "c", get=urls.get, put=urls.put
        )
    assert caught.value.code == "lora.call.blob"
    assert caught.value.context["sha256"] == call.inputs[0].sha256
    assert urls.gets == []
