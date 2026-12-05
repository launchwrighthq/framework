"""The host client against the broker wire: the beat body and typed calls over
HTTP with the broker app in process."""

from __future__ import annotations

import hashlib
import json
from collections.abc import AsyncIterator
from pathlib import Path

import httpx
import pytest
from launchwright.gpu import CallRequest, GpuCalls, HttpBrokerClient, ObjectRef
from launchwright.gpu.agent import VramReading
from launchwright.gpu.broker import BeatBody, Call
from launchwright.gpu.testing import FakeStorageUrls, broker_client
from launchwright.kernel import LaunchwrightError

from ....support.broker import SERVICE, Rig, open_rig

AUDIO = b"input audio bytes"
TEXT = b"the transcript"
INPUT = ObjectRef(key="uploads/a.wav", sha256=hashlib.sha256(AUDIO).hexdigest(), size=len(AUDIO))
REQUEST = CallRequest(service=SERVICE, inputs=(INPUT,), params={"lang": "en"})


@pytest.fixture
async def rig() -> AsyncIterator[Rig]:
    async with open_rig() as opened:
        opened.storage.put(INPUT.key, AUDIO)
        yield opened


@pytest.fixture
async def host(rig: Rig) -> AsyncIterator[tuple[HttpBrokerClient, FakeStorageUrls]]:
    urls = FakeStorageUrls(rig.storage)
    client = broker_client(rig.broker, rig.token, urls)
    yield client, urls
    await client.close()


async def claimed(rig: Rig, client: HttpBrokerClient) -> Call:
    """Submit ``REQUEST`` through the ``GpuCalls`` of the container and claim it as the host."""
    await (await rig.container.get(GpuCalls)).submit(REQUEST)
    [call] = await client.claim()
    return call


def result_file(root: Path, body: bytes = TEXT) -> Path:
    path = root / "transcript.txt"
    path.write_bytes(body)
    return path


async def test_sends_the_vram_of_a_beat_in_the_fields_of_the_broker_beat_body() -> None:
    bodies: list[dict[str, object]] = []

    def answer(request: httpx.Request) -> httpx.Response:
        bodies.append(json.loads(request.content))
        return httpx.Response(200, json={"drain": False})

    client = HttpBrokerClient(
        "http://broker.test", "lwb.h1.secret", transport=httpx.MockTransport(answer)
    )
    await client.beat(2, vram=VramReading(81920, 512))
    await client.beat(0, vram=VramReading(81920, None))
    await client.close()
    full, partial = (BeatBody.model_validate(body) for body in bodies)
    assert (full.busy, full.vram_total_mb, full.vram_free_mb) == (2, 81920, 512)
    assert (partial.vram_total_mb, partial.vram_free_mb) == (81920, None)
    assert "vram_free_mb" not in bodies[1]


async def test_ends_a_typed_call_with_its_fetched_input_and_its_put_output(
    rig: Rig, host: tuple[HttpBrokerClient, FakeStorageUrls], tmp_path: Path
) -> None:
    client, urls = host
    submitted = await (await rig.container.get(GpuCalls)).submit(REQUEST)
    [call] = await client.claim()
    [fetched] = await client.fetch_inputs(call, tmp_path / "in")
    outputs = await client.put_outputs(call, [result_file(tmp_path)])
    await client.done(call.id, call.service, 2.0, outputs=outputs)
    assert call.id == submitted.call_id
    assert fetched.read_bytes() == AUDIO
    slot = call.outputs[0].key
    assert outputs == [ObjectRef(key=slot, sha256=hashlib.sha256(TEXT).hexdigest(), size=len(TEXT))]
    assert (urls.gets, urls.puts, urls.authorized) == ([INPUT.key], [slot], 0)
    job = rig.queue.jobs[call.id]
    assert job.state == "succeeded"
    assert job.result == {"digest": REQUEST.digest, "outputs": [outputs[0].model_dump()]}


async def test_reuses_the_outputs_of_a_call_that_a_host_ended_over_http(
    rig: Rig, host: tuple[HttpBrokerClient, FakeStorageUrls], tmp_path: Path
) -> None:
    client, _ = host
    calls = await rig.container.get(GpuCalls)
    await calls.submit(REQUEST)
    [call] = await client.claim()
    outputs = await client.put_outputs(call, [result_file(tmp_path)])
    await client.done(call.id, call.service, 2.0, outputs=outputs)
    again = await calls.submit(REQUEST)
    assert (again.reused, again.outputs) == (True, tuple(outputs))


async def test_refuses_an_input_whose_bytes_differ_and_deletes_the_file(
    rig: Rig, host: tuple[HttpBrokerClient, FakeStorageUrls], tmp_path: Path
) -> None:
    client, _ = host
    call = await claimed(rig, client)
    rig.storage.put(INPUT.key, AUDIO.upper())
    with pytest.raises(LaunchwrightError) as info:
        await client.fetch_inputs(call, tmp_path / "in")
    assert (info.value.code, info.value.context) == ("gpu.call.input_invalid", {"key": INPUT.key})
    assert not (tmp_path / "in" / "0").exists()


async def test_a_done_without_outputs_leaves_the_typed_call_running(
    rig: Rig, host: tuple[HttpBrokerClient, FakeStorageUrls]
) -> None:
    client, _ = host
    call = await claimed(rig, client)
    with pytest.raises(LaunchwrightError) as info:
        await client.done(call.id, call.service, 2.0)
    assert (info.value.code, info.value.context["status"]) == ("gpu.broker.refused", 422)
    assert rig.queue.jobs[call.id].state == "running"


async def test_refuses_more_files_than_slots_before_any_put(
    rig: Rig, host: tuple[HttpBrokerClient, FakeStorageUrls], tmp_path: Path
) -> None:
    client, urls = host
    call = await claimed(rig, client)
    paths = [result_file(tmp_path)] * (len(call.outputs) + 1)
    with pytest.raises(LaunchwrightError) as info:
        await client.put_outputs(call, paths)
    assert info.value.code == "gpu.call.output_invalid"
    assert urls.puts == []


async def test_a_refused_put_names_the_slot_and_never_the_url(
    rig: Rig, host: tuple[HttpBrokerClient, FakeStorageUrls], tmp_path: Path
) -> None:
    client, urls = host
    call = await claimed(rig, client)
    urls.refuse = 403
    slot = call.outputs[0]
    with pytest.raises(LaunchwrightError) as info:
        await client.put_output(slot, result_file(tmp_path))
    assert (info.value.code, info.value.context) == (
        "gpu.call.transfer",
        {"method": "PUT", "key": slot.key, "status": 403},
    )
    assert slot.url not in str(info.value)
