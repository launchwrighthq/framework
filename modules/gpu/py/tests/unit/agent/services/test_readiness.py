"""The readiness probe and the restart backoff of the host agent."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from launchwright.gpu.agent import AgentSettings, HostAgent, RestartPolicy, restart_delay
from launchwright.gpu.testing import FakeBrokerClient, FakeProbe, FakeSpawner
from launchwright.testing import FakeClock

SERVICE = "image.generate"
URL = "http://127.0.0.1:8100/health"


def settings(tmp_path: Path, **service: Any) -> AgentSettings:
    return AgentSettings.model_validate(
        {
            "families": {"image": "/opt/svc/image/bin/python"},
            "services": [
                {
                    "name": SERVICE,
                    "family": "image",
                    "entry": "app.image:serve",
                    "stallSeconds": 100_000,
                    **service,
                }
            ],
            "stateDir": str(tmp_path),
            "restart": {"backoffSeconds": 10, "backoffMaxSeconds": 40, "maxRestarts": 4},
        }
    )


async def started(
    tmp_path: Path, probe: FakeProbe | None = None, **service: Any
) -> tuple[HostAgent, FakeSpawner, FakeClock]:
    spawner, clock = FakeSpawner(), FakeClock()
    agent = HostAgent(
        FakeBrokerClient([SERVICE]),
        spawner,
        settings(tmp_path, **service),
        clock=clock,
        probe=probe or FakeProbe(),
    )
    await agent.start()
    return agent, spawner, clock


def test_the_first_restart_runs_at_once_then_the_wait_doubles_to_the_cap() -> None:
    policy = RestartPolicy(backoff_seconds=10, backoff_max_seconds=40)
    assert [restart_delay(n, policy) for n in range(1, 6)] == [0, 10, 20, 40, 40]


async def test_a_replica_is_ready_once_its_url_answers(tmp_path: Path) -> None:
    probe = FakeProbe()
    agent, _, clock = await started(tmp_path, probe, readyUrl=URL, readySeconds=300)
    assert (await agent.tick()).spawned == [f"{SERVICE}#0"]
    await clock.advance(100)
    assert (await agent.tick()).ready == []
    probe.ok[URL] = True
    assert (await agent.tick()).ready == [f"{SERVICE}#0"]
    assert agent.replicas[(SERVICE, 0)].ready_at == clock.timestamp()
    assert probe.urls == [URL, URL]


async def test_no_answer_within_the_ready_time_restarts_the_replica(tmp_path: Path) -> None:
    agent, spawner, clock = await started(tmp_path, readyUrl=URL, readySeconds=300)
    await agent.tick()
    first = spawner.processes[0]
    await clock.advance(301)
    result = await agent.tick()
    assert result.unready == [f"{SERVICE}#0"]
    assert first.signals == ["KILL"]
    assert result.spawned == [f"{SERVICE}#0"]


async def test_a_ready_replica_restarts_after_its_probe_failures(tmp_path: Path) -> None:
    probe = FakeProbe({URL: True})
    agent, _, _ = await started(tmp_path, probe, readyUrl=URL, probeFailures=2)
    await agent.tick()
    await agent.tick()
    probe.ok[URL] = False
    assert (await agent.tick()).unready == []
    probe.ok[URL] = True
    assert (await agent.tick()).unready == []
    probe.ok[URL] = False
    await agent.tick()
    assert (await agent.tick()).unready == [f"{SERVICE}#0"]


async def test_a_crash_loop_backs_off_and_then_stays_down(tmp_path: Path) -> None:
    agent, spawner, clock = await started(tmp_path)
    await agent.tick()
    waits: list[float] = []
    for _ in range(4):
        count = len(spawner.processes)
        spawner.processes[-1].exit_code = 1
        result = await agent.tick()
        waited = 0.0
        while len(spawner.processes) == count:
            assert result.waiting == ([f"{SERVICE}#0"] if waited == 0 else [])
            await clock.advance(5)
            waited += 5
            result = await agent.tick()
        waits.append(waited)
        assert result.spawned == [f"{SERVICE}#0"]
    assert waits == [0, 10, 20, 40]
    spawner.processes[-1].exit_code = 1
    result = await agent.tick()
    assert result.failed == [f"{SERVICE}#0"]
    await clock.advance(1000)
    assert (await agent.tick()).spawned == []


async def test_a_replica_stable_for_the_stable_time_starts_over(tmp_path: Path) -> None:
    agent, spawner, clock = await started(tmp_path)
    await agent.tick()
    for _ in range(2):
        spawner.processes[-1].exit_code = 1
        await agent.tick()
        await clock.advance(10)
        await agent.tick()
    assert agent.replicas[(SERVICE, 0)].restarts == 2
    await clock.advance(600)
    spawner.processes[-1].exit_code = 1
    result = await agent.tick()
    assert result.spawned == [f"{SERVICE}#0"]
    assert agent.replicas[(SERVICE, 0)].restarts == 1


async def test_a_new_release_restarts_without_a_wait(tmp_path: Path) -> None:
    agent, spawner, _ = await started(tmp_path)
    await agent.tick()
    replica = agent.replicas[(SERVICE, 0)]
    replica.restarts = 3
    replica.planned = True
    spawner.processes[-1].exit_code = 0
    result = await agent.tick()
    assert result.spawned == [f"{SERVICE}#0"]
    assert agent.replicas[(SERVICE, 0)].restarts == 0
