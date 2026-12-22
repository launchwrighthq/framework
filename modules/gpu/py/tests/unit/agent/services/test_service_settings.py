"""The live service settings of a beat over the agent file: copies, timeouts, old brokers."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest
from launchwright.gpu.agent import AgentSettings, HostAgent
from launchwright.gpu.broker import ServiceTuning
from launchwright.gpu.broker.services.wire import MAX_COPIES
from launchwright.gpu.testing import FakeBrokerClient, FakeProbe, FakeSpawner
from launchwright.testing import FakeClock

SERVICE = "text.chat"
OTHER = "text.rank"
URL = "http://127.0.0.1:8100/health"


class Host:
    """An agent with one entry of 2 replicas. Its readiness probe never answers."""

    def __init__(self, root: Path, **service: Any) -> None:
        self.client = FakeBrokerClient([SERVICE, OTHER])
        self.spawner = FakeSpawner()
        self.clock = FakeClock()
        named = {} if "services" in service else {"name": SERVICE}
        entry = {"family": "text", "entry": "app.text:serve", "replicas": 2, **named, **service}
        settings = AgentSettings.model_validate(
            {
                "families": {"text": "/opt/svc/text/bin/python"},
                "services": [entry],
                "stateDir": str(root),
            }
        )
        self.agent = HostAgent(
            self.client, self.spawner, settings, clock=self.clock, probe=FakeProbe()
        )

    async def started(self) -> Host:
        await self.agent.start()
        await self.agent.tick()
        return self

    async def give(self, **values: Any) -> None:
        """Send settings of ``SERVICE`` in the next beat."""
        self.client.settings = {SERVICE: ServiceTuning(**values)}
        await self.agent.tick()

    def end_all(self) -> None:
        for process in self.spawner.processes:
            process.exit_code = 0

    @property
    def signals(self) -> list[list[str]]:
        return [process.signals for process in self.spawner.processes]


async def test_new_copies_start_after_each_running_call_ended(tmp_path: Path) -> None:
    host = await Host(tmp_path).started()
    first, second = host.spawner.processes
    await host.give(copies=3)
    await host.agent.tick()
    assert host.signals == [["TERM"], ["TERM"]]
    first.exit_code = 0
    assert (await host.agent.tick()).spawned == []
    second.exit_code = 0
    assert (await host.agent.tick()).spawned == [f"{SERVICE}#{n}" for n in range(3)]
    assert [r.restarts for r in host.agent.replicas.values()] == [0, 0, 0]


async def test_fewer_copies_leave_the_smaller_count_running(tmp_path: Path) -> None:
    host = await Host(tmp_path).started()
    await host.give(copies=1)
    host.end_all()
    await host.agent.tick()
    await host.agent.tick()
    assert len(host.spawner.live(SERVICE)) == 1
    [beat] = host.agent.service_beats()
    assert (beat.live, beat.state) == (1, "ready")


async def test_a_new_stall_time_holds_for_a_running_replica(tmp_path: Path) -> None:
    host = await Host(tmp_path, stallSeconds=600).started()
    await host.give(stall_seconds=60)
    assert host.signals == [[], []]
    await host.clock.advance(61)
    assert (await host.agent.tick()).stalled == [f"{SERVICE}#0", f"{SERVICE}#1"]


async def test_a_longer_ready_time_keeps_a_replica_that_still_loads(tmp_path: Path) -> None:
    loads = {"readyUrl": URL, "readySeconds": 60, "stallSeconds": 100_000, "replicas": 1}
    host = await Host(tmp_path, **loads).started()
    await host.give(ready_seconds=300)
    await host.clock.advance(200)
    assert (await host.agent.tick()).unready == []
    await host.clock.advance(101)
    assert (await host.agent.tick()).unready == [f"{SERVICE}#0"]


async def test_a_setting_that_ends_brings_the_file_value_back(tmp_path: Path) -> None:
    host = await Host(tmp_path, stallSeconds=600).started()
    await host.give(stall_seconds=60)
    host.client.settings = {}
    await host.agent.tick()
    await host.clock.advance(61)
    assert (await host.agent.tick()).stalled == []


async def test_an_answer_of_an_old_broker_keeps_the_values_in_force(tmp_path: Path) -> None:
    host = await Host(tmp_path, stallSeconds=600).started()
    await host.give(stall_seconds=60)
    host.client.settings = None
    await host.agent.tick()
    assert host.signals == [[], []]
    await host.clock.advance(61)
    assert (await host.agent.tick()).stalled == [f"{SERVICE}#0", f"{SERVICE}#1"]


async def test_copies_above_the_most_of_a_host_become_the_most(tmp_path: Path) -> None:
    host = await Host(tmp_path).started()
    await host.give(copies=MAX_COPIES + 1)
    host.end_all()
    await host.agent.tick()
    assert len(host.spawner.live(SERVICE)) == MAX_COPIES


@pytest.mark.parametrize("given", [{SERVICE: 3, OTHER: 4}, {OTHER: 3}])
async def test_a_shared_process_takes_the_first_service_that_has_a_value(
    tmp_path: Path, given: dict[str, int]
) -> None:
    host = await Host(tmp_path, services=[SERVICE, OTHER]).started()
    host.client.settings = {name: ServiceTuning(copies=n) for name, n in given.items()}
    await host.agent.tick()
    assert host.agent.services[SERVICE].replicas == 3
