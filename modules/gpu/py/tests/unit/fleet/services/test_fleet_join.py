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
from launchwright.kernel import LaunchwrightError

from ....support.fleet import Clock, fleet, plan
from ....support.routes import Recorded

SERVER = "https://join.example.test"
UNTRUSTED = {"fake": {"policy": "untrusted"}}
POOL_ENV = {"LW_POOL": "speech", "HF_TOKEN": "hf-not-a-token"}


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
