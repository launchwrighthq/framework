"""One replica process for several services: an entry with ``services`` runs one process
that claims the calls of each listed service, and an entry with ``name`` keeps one service."""

from __future__ import annotations

from collections.abc import AsyncIterator, Mapping
from pathlib import Path
from typing import Any

import httpx
import pytest
from launchwright.gpu import create_broker_app
from launchwright.gpu.agent import (
    SERVICE_ENV,
    SERVICES_ENV,
    AgentSettings,
    HostAgent,
    HttpBrokerClient,
    replica_services,
)
from launchwright.gpu.broker.services.wire import ServiceBeat
from launchwright.gpu.commands.host_command import load_agent_settings
from launchwright.gpu.testing import FakeBrokerClient, FakeSpawner
from launchwright.kernel import LaunchwrightError
from launchwright.queue import QueueManager
from launchwright.testing import FakeClock
from pydantic import ValidationError

from ....support.broker import SERVICE, Rig, open_rig

ALIGN = "speech.align"


def settings(tmp_path: Path, *entries: dict[str, Any]) -> AgentSettings:
    return AgentSettings.model_validate(
        {
            "families": {"speech": "/opt/svc/speech/bin/python"},
            "services": list(entries),
            "stateDir": str(tmp_path),
        }
    )


def shared(**more: Any) -> dict[str, Any]:
    return {"services": [SERVICE, ALIGN], "family": "speech", "entry": "app.speech:serve", **more}


class ModelServer:
    """The model server of a replica process: the first ``acquire`` starts it."""

    def __init__(self) -> None:
        self.starts = 0

    async def acquire(self) -> None:
        if self.starts == 0:
            self.starts += 1


async def serve(client: HttpBrokerClient, env: Mapping[str, str], server: ModelServer) -> list[str]:
    """The body of a replica: claim the calls of each of its services and run them on one server.
    Each call names its service, so the handler picks the engine by ``call.service``."""
    claimed: list[str] = []
    while calls := await client.claim(replica_services(env), limit=4):
        for call in calls:
            await server.acquire()
            claimed.append(call.service)
            await client.done(call.id, call.service, 1.0)
    return claimed


@pytest.fixture
async def rig() -> AsyncIterator[Rig]:
    async with open_rig() as opened:
        yield opened


async def test_one_entry_with_two_services_runs_one_process_that_claims_both(
    rig: Rig, tmp_path: Path
) -> None:
    app = create_broker_app(rig.container)
    transport = httpx.ASGITransport(app=app)
    client = HttpBrokerClient("http://broker.test", rig.token, transport=transport)
    spawner = FakeSpawner()
    agent = HostAgent(client, spawner, settings(tmp_path, shared()), clock=FakeClock())
    await agent.start()
    result = await agent.tick()
    assert result.spawned == [f"{SERVICE}#0"]
    [process] = spawner.processes
    assert process.spec.services == (SERVICE, ALIGN)
    manager = await rig.container.get(QueueManager)
    jobs = [await manager.dispatch(kind, {"audio": "key"}) for kind in (SERVICE, ALIGN)]
    server = ModelServer()
    claimed = await serve(client, process.spec.service_env, server)
    assert sorted(claimed) == sorted([SERVICE, ALIGN])
    assert server.starts == 1
    assert [rig.queue.jobs[job].state for job in jobs] == ["succeeded", "succeeded"]
    await client.close()


async def test_the_beat_reports_each_listed_service_with_the_shared_process(
    tmp_path: Path,
) -> None:
    client = FakeBrokerClient([SERVICE, ALIGN])
    agent = HostAgent(client, FakeSpawner(), settings(tmp_path, shared(version="s-1")))
    await agent.start()
    assert [(s.name, s.state, s.live) for s in client.service_reports[0] or []] == [
        (SERVICE, "starting", 0),
        (ALIGN, "starting", 0),
    ]
    await agent.tick()
    await agent.tick()
    assert client.service_reports[-1] == [
        ServiceBeat(name=name, state="ready", ready=1, live=1, restarts=0, version="s-1")
        for name in (SERVICE, ALIGN)
    ]


async def test_the_beat_reports_the_own_version_of_a_listed_service(tmp_path: Path) -> None:
    client = FakeBrokerClient([SERVICE, ALIGN])
    entry = shared(version="s-1", versions={ALIGN: "a-7"})
    agent = HostAgent(client, FakeSpawner(), settings(tmp_path, entry))
    await agent.start()
    assert [(s.name, s.version) for s in client.service_reports[0] or []] == [
        (SERVICE, "s-1"),
        (ALIGN, "a-7"),
    ]


async def test_a_listed_service_with_no_version_reports_none(tmp_path: Path) -> None:
    client = FakeBrokerClient([SERVICE, ALIGN])
    agent = HostAgent(client, FakeSpawner(), settings(tmp_path, shared(versions={SERVICE: "s-2"})))
    await agent.start()
    assert [(s.name, s.version) for s in client.service_reports[0] or []] == [
        (SERVICE, "s-2"),
        (ALIGN, None),
    ]


def test_versions_refuses_a_service_outside_the_entry_and_a_bad_value(tmp_path: Path) -> None:
    single = {"name": SERVICE, "family": "speech", "entry": "app.speech:serve"}
    refused = {
        "a service outside services": shared(versions={"speech.other": "o-1"}),
        "an entry with name": {**single, "versions": {SERVICE: "s-1"}},
        "a version outside the pattern": shared(versions={ALIGN: "a 7"}),
    }
    accepted = []
    for case, entry in refused.items():
        try:
            settings(tmp_path, entry)
        except ValidationError:
            continue
        accepted.append(case)
    assert accepted == []


async def test_the_process_claims_only_the_listed_services_that_the_token_allows(
    tmp_path: Path,
) -> None:
    spawner = FakeSpawner()
    agent = HostAgent(FakeBrokerClient([ALIGN]), spawner, settings(tmp_path, shared()))
    await agent.start()
    await agent.tick()
    [process] = spawner.processes
    assert process.spec.services == (ALIGN,)
    assert replica_services(process.spec.service_env) == [ALIGN]


async def test_an_entry_with_one_name_keeps_its_service_and_env(tmp_path: Path) -> None:
    spawner = FakeSpawner()
    entry = {"name": SERVICE, "family": "speech", "entry": "app.speech:serve"}
    agent = HostAgent(FakeBrokerClient([SERVICE]), spawner, settings(tmp_path, entry))
    await agent.start()
    assert (await agent.tick()).spawned == [f"{SERVICE}#0"]
    [process] = spawner.processes
    assert (process.spec.service, process.spec.services) == (SERVICE, (SERVICE,))
    assert process.spec.service_env == {SERVICE_ENV: SERVICE, SERVICES_ENV: SERVICE}
    assert replica_services(process.spec.service_env) == [SERVICE]


async def test_a_shared_process_gets_no_single_service_key(tmp_path: Path) -> None:
    spawner = FakeSpawner()
    agent = HostAgent(FakeBrokerClient([SERVICE, ALIGN]), spawner, settings(tmp_path, shared()))
    await agent.start()
    await agent.tick()
    [process] = spawner.processes
    assert process.spec.service_env == {SERVICES_ENV: f"{SERVICE},{ALIGN}"}


def test_a_service_name_in_two_entries_fails_the_agent_file_with_its_path(
    tmp_path: Path,
) -> None:
    path = tmp_path / "gpu-agent.toml"
    path.write_text(
        '[families]\nspeech = "/opt/svc/speech/bin/python"\n\n'
        f'[[services]]\nservices = ["{SERVICE}", "{ALIGN}"]\n'
        'family = "speech"\nentry = "app.speech:serve"\n\n'
        f'[[services]]\nname = "{ALIGN}"\nfamily = "speech"\nentry = "app.align:serve"\n',
        encoding="utf-8",
    )
    with pytest.raises(LaunchwrightError) as info:
        load_agent_settings(path)
    assert info.value.code == "gpu.host.config"
    assert str(path) in str(info.value)
    assert ALIGN in str(info.value)


@pytest.mark.parametrize(
    "entry",
    [
        {"name": SERVICE, "services": [ALIGN]},
        {},
        {"services": []},
        {"services": [SERVICE, SERVICE]},
        {"services": ["a,b"]},
    ],
)
def test_an_entry_names_its_services_one_way(tmp_path: Path, entry: dict[str, Any]) -> None:
    with pytest.raises(ValidationError):
        settings(tmp_path, {"family": "speech", "entry": "app.speech:serve", **entry})


def test_a_replica_without_a_service_key_fails() -> None:
    with pytest.raises(LaunchwrightError) as info:
        replica_services({})
    assert info.value.code == "gpu.agent.services"
