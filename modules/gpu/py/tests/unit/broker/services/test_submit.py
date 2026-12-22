"""Typed calls end to end: submit, claim with URLs, an output check before done, digest reuse."""

from __future__ import annotations

import hashlib
import json
from collections.abc import AsyncIterator
from typing import Any

import pytest
from launchwright.db import as_tenant
from launchwright.gpu.broker import CallRequest, GpuCalls, ObjectRef
from launchwright.kernel import LaunchwrightError

from ....support.broker import SERVICE, Rig, open_rig

AUDIO = b"input audio bytes"
TEXT = b"the transcript"
INPUT = ObjectRef(key="uploads/a.wav", sha256=hashlib.sha256(AUDIO).hexdigest(), size=len(AUDIO))
TENANT_A = "0190f0f0-0000-7000-8000-0000000000aa"
TENANT_B = "0190f0f0-0000-7000-8000-0000000000bb"
REQUEST = CallRequest(service=SERVICE, inputs=(INPUT,), params={"lang": "en", "beam": 5})


@pytest.fixture
async def rig() -> AsyncIterator[Rig]:
    async with open_rig() as opened:
        opened.storage.put(INPUT.key, AUDIO)
        yield opened


def calls(rig: Rig) -> GpuCalls:
    return GpuCalls(rig.broker.queue, rig.broker.objects)


async def claim(rig: Rig) -> dict[str, Any]:
    reply = await rig.http.post("/v1/calls/claim", json={}, headers=rig.auth())
    [call] = reply.json()["calls"]
    return dict(call)


def written(rig: Rig, call: dict[str, Any], data: bytes = TEXT) -> dict[str, Any]:
    """Write ``data`` to the first slot as the host would through its PUT URL."""
    key = call["outputs"][0]["key"]
    rig.storage.put(key, data)
    return {"key": key, "sha256": hashlib.sha256(data).hexdigest(), "size": len(data)}


async def done(
    rig: Rig, call: dict[str, Any], outputs: list[dict[str, Any]], service: str = SERVICE
) -> int:
    body = {"service": service, "seconds": 2, "outputs": outputs}
    reply = await rig.http.post(f"/v1/calls/{call['id']}/done", json=body, headers=rig.auth())
    return reply.status_code


async def test_claims_a_typed_call_with_input_and_output_urls(rig: Rig) -> None:
    submitted = await calls(rig).submit(REQUEST)
    call = await claim(rig)
    assert call["id"] == submitted.call_id
    assert call["digest"] == REQUEST.digest
    assert call["params"] == {"lang": "en", "beam": 5}
    [source] = call["inputs"]
    assert (source["key"], source["sha256"], source["size"]) == (
        INPUT.key,
        INPUT.sha256,
        INPUT.size,
    )
    assert "X-Fake-Method=GET" in source["url"]
    assert len(call["outputs"]) == 8
    assert all("X-Fake-Method=PUT" in slot["url"] for slot in call["outputs"])


async def test_ends_a_call_whose_outputs_match_and_keeps_them(rig: Rig) -> None:
    await calls(rig).submit(REQUEST)
    call = await claim(rig)
    output = written(rig, call)
    assert await done(rig, call, [output]) == 200
    job = rig.queue.jobs[call["id"]]
    assert job.state == "succeeded"
    assert job.result == {"digest": REQUEST.digest, "outputs": [output]}


@pytest.mark.parametrize(
    "change",
    [
        {"sha256": "0" * 64},
        {"size": len(TEXT) + 1},
        {"key": INPUT.key, "sha256": INPUT.sha256, "size": INPUT.size},
    ],
    ids=["other sha256", "other size", "outside the slots"],
)
async def test_refuses_done_when_an_output_differs(rig: Rig, change: dict[str, Any]) -> None:
    await calls(rig).submit(REQUEST)
    call = await claim(rig)
    output = {**written(rig, call), **change}
    assert await done(rig, call, [output]) == 422
    assert rig.queue.jobs[call["id"]].state == "running"


async def test_refuses_done_for_a_slot_that_holds_no_object(rig: Rig) -> None:
    await calls(rig).submit(REQUEST)
    call = await claim(rig)
    output = {"key": call["outputs"][1]["key"], "sha256": INPUT.sha256, "size": INPUT.size}
    assert await done(rig, call, [output]) == 422
    assert rig.queue.jobs[call["id"]].state == "running"


@pytest.mark.parametrize("with_output", [False, True], ids=["no output", "an output"])
async def test_refuses_done_that_names_another_service_of_the_host(
    rig: Rig, with_output: bool
) -> None:
    await calls(rig).submit(REQUEST)
    call = await claim(rig)
    outputs = [written(rig, call)] if with_output else []
    assert await done(rig, call, outputs, service="speech.align") == 422
    assert rig.queue.jobs[call["id"]].state == "running"


async def test_refuses_done_of_a_typed_call_with_no_output(rig: Rig) -> None:
    await calls(rig).submit(REQUEST)
    call = await claim(rig)
    assert await done(rig, call, []) == 422
    assert rig.queue.jobs[call["id"]].state == "running"
    assert rig.storage.head(f"calls/{SERVICE}/digest/{REQUEST.digest}.json") is None


async def test_runs_the_call_again_when_its_manifest_holds_no_output(rig: Rig) -> None:
    manifest = f"calls/{SERVICE}/digest/{REQUEST.digest}.json"
    rig.storage.put(manifest, json.dumps({"digest": REQUEST.digest, "outputs": []}))
    submitted = await calls(rig).submit(REQUEST)
    assert not submitted.reused
    assert submitted.call_id in rig.queue.jobs
    assert rig.storage.head(manifest) is None


async def test_reuses_the_verified_outputs_of_the_same_digest(rig: Rig) -> None:
    gpu = calls(rig)
    await gpu.submit(REQUEST)
    call = await claim(rig)
    output = written(rig, call)
    await done(rig, call, [output])
    again = await gpu.submit(REQUEST)
    assert again.reused
    assert again.outputs == (ObjectRef.model_validate(output),)
    assert len(rig.queue.jobs) == 1


async def test_runs_the_call_again_when_a_kept_output_changed(rig: Rig) -> None:
    gpu = calls(rig)
    await gpu.submit(REQUEST)
    call = await claim(rig)
    output = written(rig, call)
    await done(rig, call, [output])
    rig.storage.put(output["key"], b"overwritten")
    again = await gpu.submit(REQUEST)
    assert not again.reused
    assert again.call_id in rig.queue.jobs
    assert len(rig.queue.jobs) == 2


async def test_shares_one_live_call_between_two_submits(rig: Rig) -> None:
    gpu = calls(rig)
    first = await gpu.submit(REQUEST)
    second = await gpu.submit(REQUEST)
    assert first.call_id == second.call_id
    other = await gpu.submit(REQUEST.model_copy(update={"params": {"lang": "de"}}))
    assert other.call_id != first.call_id


async def test_gives_each_tenant_its_own_live_call(rig: Rig) -> None:
    gpu = calls(rig)
    first = await gpu.submit(REQUEST, tenant_id=TENANT_A)
    with as_tenant(TENANT_B):
        other = await gpu.submit(REQUEST)
        again = await gpu.submit(REQUEST)
    assert first.digest == other.digest
    assert first.call_id != other.call_id == again.call_id
    assert [f.job.tenant_id for f in rig.queue.jobs.values()] == [TENANT_A, TENANT_B]


async def test_refuses_a_submit_whose_input_is_missing(rig: Rig) -> None:
    missing = ObjectRef(key="uploads/none.wav", sha256=INPUT.sha256, size=INPUT.size)
    with pytest.raises(LaunchwrightError) as info:
        await calls(rig).submit(REQUEST.model_copy(update={"inputs": (missing,)}))
    assert info.value.code == "gpu.call.input_invalid"
    assert rig.queue.jobs == {}


async def test_ends_a_job_with_a_broken_typed_payload_dead(rig: Rig) -> None:
    job_id = await rig.broker.queue.enqueue(
        SERVICE, {"digest": "not-a-digest"}, tenant_id=None
    )
    reply = await rig.http.post("/v1/calls/claim", json={}, headers=rig.auth())
    assert reply.json() == {"calls": []}
    job = rig.queue.jobs[job_id]
    assert job.state == "dead"
    assert job.job.last_error == "gpu.call.input_invalid"


async def test_refuses_outputs_for_an_untyped_call(rig: Rig) -> None:
    job = await rig.broker.queue.enqueue(SERVICE, {"audio": "a.wav"}, tenant_id=None)
    call = await claim(rig)
    output = {"key": f"calls/{SERVICE}/{job}/out/0", "sha256": INPUT.sha256, "size": INPUT.size}
    assert await done(rig, call, [output]) == 422
    assert await done(rig, call, []) == 200
