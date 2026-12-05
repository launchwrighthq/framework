"""Per-service env, args and version of the agent file, and the per-service state that the
register and each beat report."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest
from launchwright.gpu.agent import AgentSettings, HostAgent
from launchwright.gpu.broker.services.wire import BeatBody, ServiceBeat, service_fields
from launchwright.gpu.testing import FakeBrokerClient, FakeProbe, FakeSpawner
from launchwright.testing import FakeClock
from pydantic import ValidationError

CHAT = "gpu.chat"
PICK = "gpu.pick"
READY = "http://127.0.0.1:9000/ready"


def settings(tmp_path: Path, **pick: Any) -> AgentSettings:
    return AgentSettings.model_validate(
        {
            "families": {"vllm": "/opt/svc/vllm/bin/python"},
            "services": [
                {
                    "name": CHAT,
                    "family": "vllm",
                    "entry": "app.chat:serve",
                    "env": {"MODEL_ROLE": "chat", "MAX_TOKENS": "4096"},
                    "args": ["--port", "9000"],
                    "version": "chat-2",
                },
                {"name": PICK, "family": "vllm", "entry": "app.chat:serve", **pick},
            ],
            "stateDir": str(tmp_path),
            "restart": {"maxRestarts": 1},
        }
    )


async def started(
    tmp_path: Path, **pick: Any
) -> tuple[HostAgent, FakeSpawner, FakeBrokerClient, FakeProbe]:
    spawner, client, probe = FakeSpawner(), FakeBrokerClient([CHAT, PICK]), FakeProbe()
    agent = HostAgent(
        client,
        spawner,
        settings(tmp_path, **pick),
        clock=FakeClock(),
        probe=probe,
        replica_env={"HF_HOME": "/weights", "MODEL_ROLE": "base"},
    )
    await agent.start()
    return agent, spawner, client, probe


async def test_a_replica_starts_with_the_env_and_args_of_its_service(tmp_path: Path) -> None:
    agent, spawner, _, _ = await started(tmp_path)
    await agent.tick()
    [chat] = spawner.live(CHAT)
    [pick] = spawner.live(PICK)
    assert chat.spec.env == {"HF_HOME": "/weights", "MODEL_ROLE": "chat", "MAX_TOKENS": "4096"}
    assert chat.spec.argv[-3:] == ["app.chat:serve", "--port", "9000"]
    assert pick.spec.env == {"HF_HOME": "/weights", "MODEL_ROLE": "base"}
    assert pick.spec.argv[-1] == "app.chat:serve"


@pytest.mark.parametrize(
    ("env", "match"),
    [
        ({"LW_BROKER_TOKEN": "x"}, "LW_"),
        ({"lower": "x"}, "name"),
        ({"DATABASE_URL": "postgres://u:p@h/db"}, "connection string"),
        ({"STORE": "https://key:secret@store.example.test"}, "connection string"),
    ],
)
def test_a_reserved_name_or_a_connection_string_is_refused_at_load(
    tmp_path: Path, env: dict[str, str], match: str
) -> None:
    with pytest.raises(ValidationError, match=match):
        settings(tmp_path, env=env)


def test_a_version_outside_the_pattern_is_refused(tmp_path: Path) -> None:
    with pytest.raises(ValidationError):
        settings(tmp_path, version="v 2")


async def test_register_reports_each_service_as_starting_with_its_version(
    tmp_path: Path,
) -> None:
    _, _, client, _ = await started(tmp_path)
    assert client.service_reports[0] == [
        ServiceBeat(name=CHAT, state="starting", ready=0, live=0, restarts=0, version="chat-2"),
        ServiceBeat(name=PICK, state="starting", ready=0, live=0, restarts=0),
    ]


async def test_each_beat_reports_ready_starting_and_failed_services(tmp_path: Path) -> None:
    agent, spawner, client, probe = await started(tmp_path, readyUrl=READY)
    await agent.tick()
    await agent.tick()
    by_name = {s.name: s for s in client.service_reports[-1] or []}
    assert by_name[CHAT] == ServiceBeat(
        name=CHAT, state="ready", ready=1, live=1, restarts=0, version="chat-2"
    )
    assert by_name[PICK].state == "starting"
    assert (by_name[PICK].live, by_name[PICK].ready) == (1, 0)
    probe.ok[READY] = True
    await agent.tick()
    await agent.tick()
    assert {s.name: s.state for s in client.service_reports[-1] or []}[PICK] == "ready"
    for _ in range(3):
        for process in spawner.live(CHAT):
            process.exit_code = 1
        await agent.tick()
    await agent.tick()
    chat = {s.name: s for s in client.service_reports[-1] or []}[CHAT]
    assert chat.state == "failed"
    assert chat.live == 0
    assert chat.restarts >= 1


def test_a_beat_without_services_keeps_the_stored_value() -> None:
    assert BeatBody.model_validate({"busy": 0}).services is None
    assert service_fields(None) == {}
    beat = ServiceBeat(name=CHAT, state="ready", ready=1, live=1, restarts=0)
    assert service_fields([beat]) == {
        "service_states": [
            {"name": CHAT, "state": "ready", "ready": 1, "live": 1, "restarts": 0, "version": None}
        ]
    }


def test_a_beat_holds_at_most_64_services() -> None:
    one = {"name": CHAT, "state": "ready", "ready": 1, "live": 1, "restarts": 0}
    with pytest.raises(ValidationError):
        BeatBody.model_validate({"services": [one] * 65})
