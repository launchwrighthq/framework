"""The fleet with a host join: the join keys of the host env, a failed key call and the logs."""

from __future__ import annotations

import logging
from pathlib import Path
from typing import cast

import pytest
from launchwright.gpu.fleet import (
    BROKER_TOKEN,
    BROKER_URL,
    HOST_ID,
    JOIN_FAILED,
    JOIN_KEY,
    JOIN_SERVER,
    FakeGpuProvider,
    FakeHostJoin,
    NoneHostJoin,
    TailscaleHostJoin,
)
from launchwright.gpu.services.errors import CAPACITY, REFUSED
from launchwright.kernel import LaunchwrightError

from ....support.fleet import Clock, fleet, plan
from ....support.routes import Recorded

SERVER = "https://join.example.test"
UNTRUSTED = {"fake": {"policy": "untrusted"}}
POOL_ENV = {"LW_POOL": "speech", "HF_TOKEN": "hf-not-a-token"}
REFUSING = {"fake": {"createError": REFUSED, "createStatus": 400}}


def tailscale_join(tmp_path: Path) -> TailscaleHostJoin:
    file = tmp_path / "tailnet-api-credential"
    file.write_text("tskey-api-kOWN-notARealToken\n", encoding="utf-8")
    file.chmod(0o600)
    return TailscaleHostJoin(
        {"credentialFile": str(file), "loginServer": SERVER, "tags": ["tag:example-host"]}
    )


async def test_removes_the_node_of_a_released_host() -> None:
    join = FakeHostJoin()
    f = fleet(plan(), Clock(), join=join)
    [host] = await f.rent("speech")
    await f.release(host.id)
    assert join.removed == [host.label]


async def test_removes_the_node_of_a_reaped_machine() -> None:
    join = FakeHostJoin()
    f = fleet(plan(), Clock(), join=join)
    [host] = await f.rent("speech")
    assert host.machine_id is not None
    cast(FakeGpuProvider, f.manager.driver("fake")).set_state(host.machine_id, "dead")
    assert await f.reap() == [host.machine_id]
    assert join.removed == [host.label]


async def test_ends_the_release_and_logs_an_error_when_the_node_removal_fails(
    caplog: pytest.LogCaptureFixture,
) -> None:
    f = fleet(plan(), Clock(), join=FakeHostJoin({"failRemove": True}))
    [host] = await f.rent("speech")
    with caplog.at_level(logging.ERROR, logger="launchwright.gpu.fleet"):
        released = await f.release(host.id)
    assert released.state == "released"
    errors = [r for r in caplog.records if r.levelno >= logging.ERROR]
    assert [vars(r)["label"] for r in errors] == [host.label]


async def test_discards_the_key_of_a_create_that_the_supplier_refused() -> None:
    join = FakeHostJoin()
    f = fleet(plan(), Clock(), drivers=REFUSING, join=join)
    with pytest.raises(LaunchwrightError):
        await f.rent("speech")
    assert join.discarded == ["fake-key-id-1"]


async def test_discards_the_key_of_each_offer_without_capacity() -> None:
    join = FakeHostJoin()
    f = fleet(plan(), Clock(), drivers={"fake": {"createError": CAPACITY}}, join=join)
    with pytest.raises(LaunchwrightError):
        await f.rent("speech")
    assert join.discarded == ["fake-key-id-1", "fake-key-id-2"]


async def test_keeps_the_key_of_a_create_that_may_have_made_a_machine() -> None:
    # The machine may run with the key; the reaper destroys it and removes its node.
    join = FakeHostJoin()
    drivers = {"fake": {"createError": REFUSED, "createStatus": 502, "createUncertain": True}}
    f = fleet(plan(), Clock(), drivers=drivers, join=join)
    with pytest.raises(LaunchwrightError):
        await f.rent("speech")
    assert join.discarded == []


async def test_sends_the_key_delete_to_the_tailnet_api_after_a_refused_create(
    recorded: Recorded, tmp_path: Path
) -> None:
    router = recorded("tailscale.json")
    f = fleet(plan(), Clock(), drivers=REFUSING, join=tailscale_join(tmp_path))
    with pytest.raises(LaunchwrightError) as info:
        await f.rent("speech")
    assert info.value.code == REFUSED
    assert [(c.request.method, c.request.url.path) for c in router.calls] == [
        ("POST", "/api/v2/tailnet/-/keys"),
        ("DELETE", "/api/v2/tailnet/-/keys/kTEST1CNTRL"),
    ]


async def test_asks_the_tailnet_api_for_the_node_of_a_released_host(
    recorded: Recorded, tmp_path: Path
) -> None:
    router = recorded("tailscale.json")
    f = fleet(plan(), Clock(), join=tailscale_join(tmp_path))
    [host] = await f.rent("speech")
    await f.release(host.id)
    devices = [c.request for c in router.calls if c.request.url.path.endswith("/devices")]
    assert len(devices) == 1


def host_envs(provider: FakeGpuProvider) -> list[dict[str, str]]:
    return [machine.env for machine in provider.machines.values()]


async def test_gives_each_untrusted_host_its_own_join_key_and_the_server() -> None:
    join = FakeHostJoin({"loginServer": SERVER})
    f = fleet(plan(env=POOL_ENV), Clock(), drivers=UNTRUSTED, join=join)
    hosts = await f.rent("speech", count=2)
    envs = host_envs(cast(FakeGpuProvider, f.manager.driver("fake")))
    assert [set(env) for env in envs] == [
        {BROKER_URL, BROKER_TOKEN, HOST_ID, JOIN_KEY, JOIN_SERVER}
    ] * 2
    assert [env[JOIN_KEY] for env in envs] == ["fake-join-key-1", "fake-join-key-2"]
    assert {env[JOIN_SERVER] for env in envs} == {SERVER}
    assert join.labels == [host.label for host in hosts]


async def test_rents_no_host_when_the_key_call_fails() -> None:
    f = fleet(plan(), Clock(), join=FakeHostJoin({"fail": True}))
    with pytest.raises(LaunchwrightError) as info:
        await f.rent("speech")
    assert info.value.code == JOIN_FAILED
    provider = cast(FakeGpuProvider, f.manager.driver("fake"))
    assert (provider.creates, provider.machines) == (0, {})
    assert await f.store.hosts(live=False) == []


async def test_fails_the_rent_when_the_tailnet_api_refuses_the_key(
    recorded: Recorded, tmp_path: Path
) -> None:
    recorded("tailscale-refused.json")
    file = tmp_path / "tailnet-api-credential"
    file.write_text("tskey-api-kOWN-notARealToken\n", encoding="utf-8")
    file.chmod(0o600)
    join = TailscaleHostJoin(
        {"credentialFile": str(file), "loginServer": SERVER, "tags": ["tag:example-host"]}
    )
    f = fleet(plan(), Clock(), join=join)
    with pytest.raises(LaunchwrightError) as info:
        await f.rent("speech")
    assert info.value.code == JOIN_FAILED
    assert cast(FakeGpuProvider, f.manager.driver("fake")).creates == 0


@pytest.mark.parametrize("join", [None, NoneHostJoin()])
async def test_adds_no_env_key_without_a_host_join(join: NoneHostJoin | None) -> None:
    # A pool cannot set the join keys itself: only a join driver gives them.
    env = {**POOL_ENV, JOIN_KEY: "pool-set-key", JOIN_SERVER: SERVER}
    f = fleet(plan(env=env), Clock(), drivers=UNTRUSTED, join=join)
    await f.rent("speech")
    [sent] = host_envs(cast(FakeGpuProvider, f.manager.driver("fake")))
    assert set(sent) == {BROKER_URL, BROKER_TOKEN, HOST_ID}


async def test_writes_no_join_key_to_the_fleet_log(caplog: pytest.LogCaptureFixture) -> None:
    f = fleet(plan(env=POOL_ENV), Clock(), drivers=UNTRUSTED, join=FakeHostJoin())
    with caplog.at_level(logging.DEBUG, logger="launchwright"):
        await f.rent("speech")
        await f.reap()
    assert caplog.records, "the rent of an untrusted host logs the stripped keys"
    logged = "\n".join(f"{r.getMessage()} {vars(r)!r}" for r in caplog.records)
    assert "fake-join-key-1" not in logged
