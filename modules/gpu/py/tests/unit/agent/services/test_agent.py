"""The host agent with fake processes: spawn per service, respawn, stall kill, drain, beat."""

from __future__ import annotations

import asyncio
import os
from pathlib import Path

import pytest
from launchwright.gpu.agent import (
    AGENT_ENV,
    RUN_ENV,
    AgentSettings,
    HostAgent,
    HostProcess,
    OrphanReaper,
)
from launchwright.gpu.broker import CodeReport
from launchwright.gpu.testing import FakeBrokerClient, FakeProcessTable, FakeSpawner
from launchwright.gpu_image import RunningCode
from launchwright.testing import FakeClock

SPEECH = "speech.transcribe"
IMAGE = "image.generate"


def settings(tmp_path: Path) -> AgentSettings:
    return AgentSettings.model_validate(
        {
            "families": {
                "speech": "/opt/venvs/speech/bin/python",
                "image": "/opt/venvs/image/bin/python",
            },
            "services": [
                {"name": SPEECH, "family": "speech", "entry": "app.speech:serve", "replicas": 2},
                {"name": IMAGE, "family": "image", "entry": "app.image:serve", "stallSeconds": 60},
            ],
            "drainSeconds": 120,
            "stateDir": str(tmp_path),
        }
    )


async def started(
    tmp_path: Path, services: list[str] | None = None
) -> tuple[HostAgent, FakeSpawner, FakeBrokerClient, FakeClock]:
    spawner, client, clock = (
        FakeSpawner(),
        FakeBrokerClient(services or [SPEECH, IMAGE]),
        FakeClock(),
    )
    agent = HostAgent(client, spawner, settings(tmp_path), clock=clock)
    await agent.start()
    return agent, spawner, client, clock


async def test_one_replica_per_service_in_its_family_interpreter(tmp_path: Path) -> None:
    agent, spawner, _, _ = await started(tmp_path)
    result = await agent.tick()
    assert sorted(result.spawned) == [f"{IMAGE}#0", f"{SPEECH}#0", f"{SPEECH}#1"]
    image = spawner.live(IMAGE)[0].spec
    assert image.interpreter == "/opt/venvs/image/bin/python"
    assert image.argv[0] == "/opt/venvs/image/bin/python"
    assert image.argv[-1] == "app.image:serve"
    assert (await agent.tick()).spawned == []


async def test_only_the_services_of_the_registration_run(tmp_path: Path) -> None:
    agent, spawner, _, _ = await started(tmp_path, services=[IMAGE])
    await agent.tick()
    assert spawner.live(SPEECH) == []
    assert len(spawner.live(IMAGE)) == 1


async def test_an_exited_replica_is_spawned_again(tmp_path: Path) -> None:
    agent, spawner, _, _ = await started(tmp_path)
    await agent.tick()
    spawner.live(IMAGE)[0].exit_code = 1
    result = await agent.tick()
    assert result.exited == [f"{IMAGE}#0"]
    assert result.spawned == [f"{IMAGE}#0"]
    assert len(spawner.live(IMAGE)) == 1


async def test_a_stalled_replica_is_killed_and_spawned_again(tmp_path: Path) -> None:
    agent, spawner, _, clock = await started(tmp_path)
    await agent.tick()
    stalled = spawner.live(IMAGE)[0]
    stalled.progress = clock.timestamp()
    await clock.advance(30)
    assert (await agent.tick()).stalled == []
    await clock.advance(31)
    for p in spawner.live(SPEECH):
        p.progress = clock.timestamp()
    result = await agent.tick()
    assert result.stalled == [f"{IMAGE}#0"]
    assert stalled.signals == ["KILL"]
    assert spawner.live(IMAGE)[0] is not stalled


async def test_drain_terms_every_replica_and_kills_after_the_drain_time(tmp_path: Path) -> None:
    agent, spawner, client, clock = await started(tmp_path)
    await agent.tick()
    client.drain = True
    result = await agent.tick()
    assert result.draining
    assert result.spawned == []
    assert all(p.signals == ["TERM"] for p in spawner.processes)
    spawner.live(SPEECH)[0].exit_code = 0
    result = await agent.tick()
    assert result.exited == [f"{SPEECH}#0"]
    assert result.spawned == []
    await clock.advance(121)
    result = await agent.tick()
    assert sorted(result.killed) == [f"{IMAGE}#0", f"{SPEECH}#1"]
    await agent.tick()
    assert agent.idle


async def test_busy_replicas_are_reported_and_only_answered_beats_touch_the_beat_file(
    tmp_path: Path,
) -> None:
    agent, spawner, client, _ = await started(tmp_path)
    beat = agent.beat_file
    await agent.tick()
    spawner.live(SPEECH)[0].holding = True
    os.utime(beat.path, (1, 1))
    await agent.tick()
    assert client.beats[-1] == 1
    assert (beat.last_beat() or 0) > 1
    client.silent = True
    os.utime(beat.path, (1, 1))
    result = await agent.tick()
    assert not result.beat
    assert beat.last_beat() == 1


async def test_run_drains_on_stop(tmp_path: Path) -> None:
    spawner, client, clock = FakeSpawner(), FakeBrokerClient([IMAGE]), FakeClock()
    agent = HostAgent(client, spawner, settings(tmp_path), clock=clock)
    stop = asyncio.Event()
    run = asyncio.create_task(agent.run(stop))
    await clock.advance(agent.settings.beat_seconds)
    assert len(spawner.live(IMAGE)) == 1
    assert not agent.draining
    stop.set()
    await clock.advance(0)
    assert agent.draining
    assert spawner.processes[0].signals == ["TERM"]
    for p in spawner.processes:
        p.exit_code = 0
    await clock.advance(1)
    await run
    assert agent.idle
    assert spawner.processes[0].signals == ["TERM"]


def test_unknown_family_is_refused(tmp_path: Path) -> None:
    with pytest.raises(ValueError, match="unknown families"):
        AgentSettings.model_validate(
            {"families": {}, "services": [{"name": "a.b", "family": "x", "entry": "m:f"}]}
        )


BASE = "0123456789ab"
CODE = "ba9876543210"
POOL_CODE = "ffffffffffff"


class Code:
    """The running code that a test sets."""

    def __init__(self) -> None:
        self.now = RunningCode("gpu", BASE, CODE, "1842-a1b2c3d")

    def __call__(self) -> RunningCode:
        return self.now


async def test_reports_the_running_code_on_register_and_on_each_beat(tmp_path: Path) -> None:
    code, client = Code(), FakeBrokerClient([SPEECH])
    agent = HostAgent(client, FakeSpawner(), settings(tmp_path), clock=FakeClock(), code=code)
    await agent.start()
    await agent.tick()
    code.now = RunningCode("gpu", BASE, POOL_CODE, "1850-0f0f0f0")
    await agent.tick()
    first = CodeReport(target="gpu", base=BASE, code=CODE, release="1842-a1b2c3d")
    second = CodeReport(target="gpu", base=BASE, code=POOL_CODE, release="1850-0f0f0f0")
    assert client.codes == [first, first, second]


async def test_starts_the_update_once_for_the_code_that_the_pool_names(tmp_path: Path) -> None:
    code, client = Code(), FakeBrokerClient([SPEECH])
    taken: list[str] = []
    agent = HostAgent(
        client,
        FakeSpawner(),
        settings(tmp_path),
        clock=FakeClock(),
        code=code,
        update=taken.append,
    )
    await agent.start()
    assert (await agent.tick()).updating is None
    client.code = POOL_CODE
    assert (await agent.tick()).updating == POOL_CODE
    assert (await agent.tick()).updating is None
    assert taken == [POOL_CODE]


async def test_restarts_the_replicas_when_the_running_code_changes(tmp_path: Path) -> None:
    code, spawner = Code(), FakeSpawner()
    agent = HostAgent(
        FakeBrokerClient([SPEECH]), spawner, settings(tmp_path), clock=FakeClock(), code=code
    )
    await agent.start()
    await agent.tick()
    code.now = RunningCode("gpu", BASE, POOL_CODE, "1850-0f0f0f0")
    assert (await agent.tick()).released == POOL_CODE
    assert [p.signals for p in spawner.processes] == [["TERM"], ["TERM"]]


def test_defaults_the_update_timeout_to_thirty_minutes() -> None:
    settings = AgentSettings.model_validate({"families": {}, "services": []})
    assert settings.update_timeout_seconds == 1800


def test_defaults_the_reap_grace_to_ten_seconds() -> None:
    settings = AgentSettings.model_validate({"families": {}, "services": []})
    assert settings.reap_grace_seconds == 10.0


async def test_ends_the_replicas_of_an_earlier_run_before_the_first_spawn(tmp_path: Path) -> None:
    table = FakeProcessTable(rows=[HostProcess(200, 200, {AGENT_ENV: "k", RUN_ENV: "old"})])
    spawner, clock = FakeSpawner(), FakeClock()
    reaper = OrphanReaper(table, "k", run="new", clock=clock)
    client = FakeBrokerClient([SPEECH, IMAGE])
    agent = HostAgent(client, spawner, settings(tmp_path), clock=clock, reaper=reaper)
    await agent.start()
    assert table.signals == [("group", 200, "SIGTERM")]
    assert spawner.processes == []
    await agent.tick()
    marker = {AGENT_ENV: "k", RUN_ENV: "new"}
    assert [p.spec.env for p in spawner.processes] == [marker, marker, marker]
