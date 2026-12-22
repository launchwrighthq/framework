"""The broker app over the shared job table: register, beat, claim, renew, done, fail, weights."""

from __future__ import annotations

import base64
import hashlib
from collections.abc import AsyncIterator
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, cast

import httpx
import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from launchwright.gpu import (
    AgentSettings,
    Drain,
    Fleet,
    GpuModuleProvider,
    HostAgent,
    HttpBrokerClient,
    PlacementRunner,
    create_broker_app,
)
from launchwright.gpu.broker import WeightUrlSigner, weight_url_message
from launchwright.gpu.fleet import BROKER_TOKEN, FakeGpuProvider
from launchwright.gpu.settings import WeightUrlSettings
from launchwright.gpu.testing import FakeSpawner
from launchwright.gpu_image import RunningCode
from launchwright.kernel import LaunchwrightError, make_container
from launchwright.queue import QueueManager, QueueProvider
from launchwright.storage import FakeStorageDriver, StorageManager, StorageProvider
from launchwright.testing import FakeClock

from ....support.broker import CONFIG, SERVICE, Rig, open_rig

BLOB = b"model weights"
SHA = hashlib.sha256(BLOB).hexdigest()


@pytest.fixture
async def rig(request: pytest.FixtureRequest) -> AsyncIterator[Rig]:
    async with open_rig(getattr(request, "param", CONFIG)) as opened:
        yield opened


async def dispatch(rig: Rig, kind: str = SERVICE) -> str:
    manager = await rig.container.get(QueueManager)
    return await manager.dispatch(kind, {"audio": "s3-key-of-input"})


async def test_register_and_beat_mark_the_host_running(rig: Rig) -> None:
    reply = await rig.http.post("/v1/hosts/register", json={}, headers=rig.auth())
    assert reply.status_code == 200
    assert reply.json()["services"] == [SERVICE, "speech.align"]
    beat = await rig.http.post("/v1/hosts/beat", json={"busy": 1}, headers=rig.auth())
    assert beat.json() == {"drain": False, "code": None, "services": {}}
    host = await rig.store.get_host(rig.host.id)
    assert host is not None
    assert host.state == "running"
    assert host.busy == 1
    assert host.registered_at is not None
    assert host.last_beat_at is not None


async def test_a_beat_stores_the_vram_reading_on_the_host_row(rig: Rig) -> None:
    body = {"busy": 0, "vram_total_mb": 81_920, "vram_free_mb": 40_000}
    beat = await rig.http.post("/v1/hosts/beat", json=body, headers=rig.auth())
    assert beat.status_code == 200
    await rig.http.post("/v1/hosts/beat", json={"busy": 1}, headers=rig.auth())
    host = await rig.store.get_host(rig.host.id)
    assert host is not None
    assert (host.vram_total_mb, host.vram_free_mb) == (81_920, 40_000)


def services_report(version: str | None) -> list[dict[str, Any]]:
    state = {"name": SERVICE, "state": "ready", "ready": 1, "live": 1, "restarts": 0}
    return [{**state, "version": version}]


async def test_claims_by_the_version_of_the_last_services_report(rig: Rig) -> None:
    report = {"services": services_report("v2")}
    await rig.http.post("/v1/hosts/register", json=report, headers=rig.auth())
    await rig.http.post("/v1/hosts/beat", json={"busy": 0}, headers=rig.auth())
    host = await rig.store.get_host(rig.host.id)
    assert host is not None
    assert host.service_states == services_report("v2")
    job = await dispatch(rig)
    claim = await rig.http.post("/v1/calls/claim", json={}, headers=rig.auth())
    assert claim.json() == {"calls": []}
    beat = {"busy": 0, "services": services_report(None)}
    await rig.http.post("/v1/hosts/beat", json=beat, headers=rig.auth())
    claim = await rig.http.post("/v1/calls/claim", json={}, headers=rig.auth())
    assert [c["id"] for c in claim.json()["calls"]] == [job]


def service_beat(state: str, name: str = SERVICE) -> dict[str, Any]:
    return {"name": name, "state": state, "ready": int(state == "ready"), "live": 1, "restarts": 0}


async def ready_at(rig: Rig) -> datetime | None:
    host = await rig.store.get_host(rig.host.id)
    assert host is not None
    return host.ready_at


async def test_sets_the_ready_time_once_at_the_first_beat_with_every_service_ready(
    rig: Rig,
) -> None:
    first = rig.broker.clock()
    rig.broker.clock = lambda: first
    services = [service_beat("ready"), service_beat("ready", "speech.align")]
    ready = {"busy": 0, "services": services}
    await rig.http.post("/v1/hosts/beat", json=ready, headers=rig.auth())
    assert await ready_at(rig) == first
    later = first + timedelta(minutes=5)
    rig.broker.clock = lambda: later
    restart = {"busy": 0, "services": [service_beat("waiting")]}
    await rig.http.post("/v1/hosts/beat", json=restart, headers=rig.auth())
    await rig.http.post("/v1/hosts/beat", json=ready, headers=rig.auth())
    assert await ready_at(rig) == first


async def test_sets_the_ready_time_while_a_service_that_the_host_does_not_run_starts(
    rig: Rig,
) -> None:
    # An agent reports every service of its image, and never spawns one outside its pool.
    at = rig.broker.clock()
    rig.broker.clock = lambda: at
    own = [service_beat("ready"), service_beat("ready", "speech.align")]
    services = [*own, service_beat("starting", "video.render")]
    body = {"busy": 0, "services": services}
    await rig.http.post("/v1/hosts/beat", json=body, headers=rig.auth())
    assert await ready_at(rig) == at


@pytest.mark.parametrize(
    "body",
    [
        {"busy": 0},
        {"busy": 0, "services": []},
        {"busy": 0, "services": [service_beat("starting"), service_beat("ready", "speech.align")]},
        {"busy": 0, "services": [service_beat("ready", "video.render")]},
    ],
    ids=["no report", "empty report", "own service starting", "no own service"],
)
async def test_sets_no_ready_time_before_every_service_is_ready(
    rig: Rig, body: dict[str, Any]
) -> None:
    beat = await rig.http.post("/v1/hosts/beat", json=body, headers=rig.auth())
    assert beat.status_code == 200
    assert await ready_at(rig) is None


@pytest.mark.parametrize(
    "body",
    [{"vram_total_mb": -1}, {"vram_free_mb": -5}, {"vram_free_mb": "lots"}, {"vram_used_mb": 1}],
    ids=["negative total", "negative free", "not an integer", "unknown field"],
)
async def test_refuses_a_beat_with_a_bad_vram_field(rig: Rig, body: dict[str, Any]) -> None:
    beat = await rig.http.post("/v1/hosts/beat", json={"busy": 0, **body}, headers=rig.auth())
    assert beat.status_code == 422
    host = await rig.store.get_host(rig.host.id)
    assert host is not None
    assert host.vram_total_mb is None


async def test_claim_renew_done_over_the_job_table(rig: Rig) -> None:
    job = await dispatch(rig)
    claim = await rig.http.post("/v1/calls/claim", json={"limit": 2}, headers=rig.auth())
    [call] = claim.json()["calls"]
    assert call["id"] == job
    assert call["payload"] == {"audio": "s3-key-of-input"}
    assert rig.queue.jobs[job].lease_owner == rig.host.id
    renew = await rig.http.post(f"/v1/calls/{job}/renew", headers=rig.auth())
    assert renew.status_code == 200
    done = await rig.http.post(
        f"/v1/calls/{job}/done", json={"service": SERVICE, "seconds": 40}, headers=rig.auth()
    )
    assert done.status_code == 200
    assert rig.queue.jobs[job].state == "succeeded"
    again = await rig.http.post(
        f"/v1/calls/{job}/done", json={"service": SERVICE, "seconds": 1}, headers=rig.auth()
    )
    assert again.status_code == 409


async def test_fail_with_retry_puts_the_call_back_later(rig: Rig) -> None:
    job = await dispatch(rig)
    await rig.http.post("/v1/calls/claim", json={}, headers=rig.auth())
    reply = await rig.http.post(
        f"/v1/calls/{job}/fail", json={"error": "CUDA out of memory"}, headers=rig.auth()
    )
    assert reply.status_code == 200
    held = rig.queue.jobs[job]
    assert held.state == "failed"
    assert held.job.last_error == "CUDA out of memory"


async def test_a_host_claims_only_the_services_of_its_token(rig: Rig) -> None:
    other = await dispatch(rig, "image.generate")
    claim = await rig.http.post("/v1/calls/claim", json={}, headers=rig.auth())
    assert claim.json() == {"calls": []}
    refused = await rig.http.post(
        "/v1/calls/claim", json={"services": ["image.generate"]}, headers=rig.auth()
    )
    assert refused.status_code == 403
    assert rig.queue.jobs[other].state == "queued"


async def test_every_token_refusal_answers_the_same(rig: Rig) -> None:
    secret = rig.token.split(".")[2]
    tokens = [
        "nonsense",
        f"lwb.unknown-host.{secret}",
        f"lwb.{rig.host.id}.wrong-secret",
    ]
    for token in tokens:
        reply = await rig.http.post("/v1/hosts/beat", json={}, headers=rig.auth(token))
        assert (reply.status_code, reply.json()) == (401, {"error": "unauthorized"})
    missing = await rig.http.post("/v1/hosts/beat", json={})
    assert missing.status_code == 401


async def test_a_released_host_loses_its_token(rig: Rig) -> None:
    fleet = await rig.container.get(Fleet)
    await fleet.release(rig.host.id)
    reply = await rig.http.post("/v1/hosts/beat", json={}, headers=rig.auth())
    assert reply.status_code == 401


async def test_a_draining_host_gets_drain_and_no_calls(rig: Rig) -> None:
    await dispatch(rig)
    await rig.store.update_host(rig.host.id, drain=True)
    beat = await rig.http.post("/v1/hosts/beat", json={}, headers=rig.auth())
    assert beat.json() == {"drain": True, "code": None, "services": {}}
    claim = await rig.http.post("/v1/calls/claim", json={}, headers=rig.auth())
    assert claim.json() == {"calls": []}


async def test_weight_urls_are_presigned_by_the_broker(rig: Rig) -> None:
    storage = await rig.container.get(StorageManager)
    driver = cast(FakeStorageDriver, storage.driver())
    driver.put(f"weights/sha256/{SHA}", BLOB)
    reply = await rig.http.post("/v1/weights/url", json={"sha256": SHA}, headers=rig.auth())
    assert reply.status_code == 200
    body = reply.json()
    assert SHA in body["url"]
    assert body["expires_in"] == 3600
    gone = await rig.http.post("/v1/weights/url", json={"sha256": "0" * 64}, headers=rig.auth())
    assert gone.status_code == 404


async def test_the_host_client_speaks_the_broker_wire(rig: Rig) -> None:
    app = create_broker_app(rig.container)
    client = HttpBrokerClient(
        "http://broker.test", rig.token, transport=httpx.ASGITransport(app=app)
    )
    assert (await client.register()).host_id == rig.host.id
    assert (await client.beat(0)).drain is False
    job = await dispatch(rig)
    [call] = await client.claim()
    await client.renew(call.id)
    await client.done(call.id, call.service, 3.0)
    assert call.id == job
    assert rig.queue.jobs[job].state == "succeeded"
    await client.close()
    bad = HttpBrokerClient("http://broker.test", "lwb.x.y", transport=httpx.ASGITransport(app=app))
    with pytest.raises(LaunchwrightError) as info:
        await bad.beat(0)
    assert info.value.code == "gpu.broker.refused"
    assert "lwb.x.y" not in str(info.value)
    await bad.close()


#: A test seed, never a real key. ``launchwright-weights`` checks the same vector.
TEST_SEED = base64.b64encode(bytes(range(32))).decode()
TEST_PUBLIC = "A6EHv/POEL4dcN0Y50vAmWfk1jCbpQ1fHdyGZBJVMbg="
VECTOR = ("ab" * 32, 1_900_000_000, "https://store.test/weights/sha256/" + "ab" * 32 + "?X-Sig=1")
VECTOR_SIGNATURE = (
    "SD/y0gIpwnyt6KAs0h66yJayx8KJNR13wNPBgzS9Ghg4FDpBFjqCNIRgTGy6NQsuSmUfp3NxRZt3EbQBYLykBQ=="
)


def test_the_weight_url_signer_matches_the_shared_vector() -> None:
    signer = WeightUrlSigner(TEST_SEED)
    assert signer.public_key == TEST_PUBLIC
    assert signer.sign(*VECTOR) == VECTOR_SIGNATURE
    assert weight_url_message(*VECTOR).startswith(b"lw-weights-url-v1\n" + b"ab" * 32 + b"\n")


async def test_a_broker_with_a_signing_key_signs_each_weight_url() -> None:
    private = Ed25519PrivateKey.generate()
    seed = base64.b64encode(private.private_bytes_raw()).decode()
    config = {**CONFIG, "gpu": {**CONFIG["gpu"], "broker": {"weights": {"signingKey": seed}}}}
    container = make_container([QueueProvider(), StorageProvider(), GpuModuleProvider()], config)
    fleet = await container.get(Fleet)
    [host] = await fleet.rent("speech")
    machine = cast(FakeGpuProvider, fleet.manager.driver("fake")).machines[host.machine_id or ""]
    storage = await container.get(StorageManager)
    cast(FakeStorageDriver, storage.driver()).put(f"weights/sha256/{SHA}", BLOB)
    app = create_broker_app(container)
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://broker.test"
    ) as http:
        reply = await http.post(
            "/v1/weights/url",
            json={"sha256": SHA},
            headers={"Authorization": f"Bearer {machine.env[BROKER_TOKEN]}"},
        )
    await container.close()
    body = reply.json()
    assert body["sha256"] == SHA
    assert body["expires_at"] > 1_700_000_000
    message = weight_url_message(SHA, body["expires_at"], body["url"])
    private.public_key().verify(base64.b64decode(body["signature"]), message)
    assert seed not in reply.text


def test_a_bad_signing_key_fails_the_settings() -> None:
    with pytest.raises(ValueError, match="signing key has 3 bytes"):
        WeightUrlSettings.model_validate({"signingKey": base64.b64encode(b"abc").decode()})


BASE = "0123456789ab"
OLD_BASE = "ffffffffffff"
CODE = "ba9876543210"
POOL_CODE = "aaaaaaaaaaaa"
#: The speech pool names a base and a code.
PINNED: dict[str, Any] = {
    **CONFIG,
    "gpu": {
        **CONFIG["gpu"],
        "plan": {
            **CONFIG["gpu"]["plan"],
            "pools": {
                "speech": {
                    "shape": "a100",
                    "services": [SERVICE, "speech.align"],
                    "base": BASE,
                    "code": POOL_CODE,
                }
            },
        },
    },
}


def report(base: str = BASE, code: str = CODE, release: str = "1842-a1b2c3d") -> dict[str, str]:
    return {"target": "gpu", "base": base, "code": code, "release": release}


async def test_register_and_beat_store_the_running_code_of_the_host(rig: Rig) -> None:
    await rig.http.post("/v1/hosts/register", json={"code": report()}, headers=rig.auth())
    host = await rig.store.get_host(rig.host.id)
    assert host is not None
    assert (host.base, host.code, host.release) == (BASE, CODE, "1842-a1b2c3d")
    body = {"busy": 0, "code": report(code=POOL_CODE, release="1850-0f0f0f0")}
    await rig.http.post("/v1/hosts/beat", json=body, headers=rig.auth())
    host = await rig.store.get_host(rig.host.id)
    assert host is not None
    assert (host.base, host.code, host.release) == (BASE, POOL_CODE, "1850-0f0f0f0")


async def test_a_beat_without_a_report_keeps_the_stored_code(rig: Rig) -> None:
    await rig.http.post("/v1/hosts/register", json={"code": report()}, headers=rig.auth())
    await rig.http.post("/v1/hosts/beat", json={"busy": 0}, headers=rig.auth())
    host = await rig.store.get_host(rig.host.id)
    assert host is not None
    assert host.code == CODE


async def test_refuses_a_report_with_a_bad_release(rig: Rig) -> None:
    body = {"busy": 0, "code": report(release="main")}
    beat = await rig.http.post("/v1/hosts/beat", json=body, headers=rig.auth())
    assert beat.status_code == 422


@pytest.mark.parametrize("rig", [PINNED], indirect=True)
async def test_a_beat_names_the_pool_code_to_a_host_on_its_base(rig: Rig) -> None:
    body = {"busy": 0, "code": report()}
    beat = await rig.http.post("/v1/hosts/beat", json=body, headers=rig.auth())
    assert beat.json() == {"drain": False, "code": POOL_CODE, "services": {}}
    body = {"busy": 0, "code": report(code=POOL_CODE)}
    beat = await rig.http.post("/v1/hosts/beat", json=body, headers=rig.auth())
    assert beat.json() == {"drain": False, "code": None, "services": {}}


@pytest.mark.parametrize("rig", [PINNED], indirect=True)
async def test_a_beat_names_no_code_to_a_host_on_another_base(rig: Rig) -> None:
    body = {"busy": 0, "code": report(base=OLD_BASE)}
    beat = await rig.http.post("/v1/hosts/beat", json=body, headers=rig.auth())
    assert beat.json() == {"drain": False, "code": None, "services": {}}


@pytest.mark.parametrize("rig", [PINNED], indirect=True)
async def test_an_agent_on_another_base_reports_its_code_and_drains(
    rig: Rig, tmp_path: Path
) -> None:
    client = HttpBrokerClient(
        "http://broker.test",
        rig.token,
        transport=httpx.ASGITransport(app=create_broker_app(rig.container)),
    )
    settings = AgentSettings.model_validate(
        {
            "families": {"speech": "/opt/svc/speech/bin/python"},
            "services": [{"name": SERVICE, "family": "speech", "entry": "app.speech:serve"}],
            "stateDir": str(tmp_path),
        }
    )
    spawner = FakeSpawner()
    running = RunningCode("gpu", OLD_BASE, CODE, "1842-a1b2c3d")
    agent = HostAgent(client, spawner, settings, clock=FakeClock(), code=lambda: running)
    await agent.start()
    assert (await agent.tick()).spawned == [f"{SERVICE}#0"]
    host = await rig.store.get_host(rig.host.id)
    assert host is not None
    assert (host.base, host.code, host.release) == (OLD_BASE, CODE, "1842-a1b2c3d")

    runner = await rig.container.get(PlacementRunner)
    results = await runner.run_once()
    assert [type(r.action) for r in results] == [Drain]
    result = await agent.tick()
    assert result.draining
    assert spawner.processes[0].signals == ["TERM"]
    await client.close()
