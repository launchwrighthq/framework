"""The host console scripts ``lw-gpu-agent`` and ``lw-gpu-watchdog``, and the release pickup."""

from __future__ import annotations

import io
import json
import os
from collections.abc import Mapping
from functools import partial
from pathlib import Path
from typing import Any

import httpx
import pytest
from launchwright.gpu.agent import AGENT_ENV, RUN_ENV, AgentSettings, HostAgent, VramReading
from launchwright.gpu.commands.host_command import (
    DESTROYED_EXIT,
    agent_main,
    build_watchdog,
    config_path,
    host_provider,
    load_agent_settings,
    run_agent,
    vram_reader,
    watchdog_main,
)
from launchwright.gpu.fleet import (
    FakeGpuProvider,
    GpuFleetManager,
    HostKeys,
    RunpodGpuProvider,
    VastGpuProvider,
)
from launchwright.gpu.testing import FakeBrokerClient, FakeProcessTable, FakeSpawner
from launchwright.kernel import LaunchwrightError

SPEECH = "speech.transcribe"
CODE_A = "a" * 12
CODE_B = "b" * 12
AGENT_TOML = """
beatSeconds = 5
stateDir = "{state}"
releaseRoot = "{root}"

[families]
speech = "/opt/svc/speech/bin/python"

[[services]]
name = "speech.transcribe"
family = "speech"
entry = "app.speech:serve"

[watchdog]
deadlineSeconds = 120
checkSeconds = 30
"""


def release_root(tmp_path: Path, release: str = CODE_A) -> Path:
    root = tmp_path / "lw"
    (root / "releases" / release).mkdir(parents=True)
    (root / "current").symlink_to(root / "releases" / release)
    return root


def write_config(tmp_path: Path, root: Path) -> Path:
    path = root / "releases" / os.readlink(root / "current").rsplit("/", 1)[-1] / "gpu-agent.toml"
    path.write_text(AGENT_TOML.format(state=tmp_path / "state", root=root), encoding="utf-8")
    return path


def test_the_agent_config_sets_the_update_probe_and_vram_limits(tmp_path: Path) -> None:
    path = tmp_path / "gpu-agent.toml"
    limits = (
        "updateTimeoutSeconds = 60\nprobeTimeoutSeconds = 2\n"
        "vramTimeoutSeconds = 3\nvramTorchTtlSeconds = 30\n"
    )
    path.write_text(limits + AGENT_TOML.format(state=tmp_path / "state", root=tmp_path / "lw"))
    settings = load_agent_settings(path)
    assert (settings.update_timeout_seconds, settings.probe_timeout_seconds) == (60, 2)
    reader = vram_reader(settings)
    assert reader.ttl == 30
    assert isinstance(reader.run, partial)
    assert reader.run.keywords == {"timeout": 3}


def test_config_path_order(tmp_path: Path) -> None:
    assert config_path({}, None) == Path("/opt/lw/current/gpu-agent.toml")
    assert config_path({"LW_RELEASE_ROOT": "/srv/lw"}) == Path("/srv/lw/current/gpu-agent.toml")
    assert config_path({"LW_AGENT_CONFIG": "/etc/a.json"}) == Path("/etc/a.json")
    assert config_path({"LW_AGENT_CONFIG": "/etc/a.json"}, "/x.toml") == Path("/x.toml")


def test_the_config_of_the_current_release_loads(tmp_path: Path) -> None:
    root = release_root(tmp_path)
    write_config(tmp_path, root)
    settings = load_agent_settings(config_path({"LW_RELEASE_ROOT": str(root)}))
    assert settings.release_root == str(root)
    assert settings.watchdog.deadline_seconds == 120
    assert [s.name for s in settings.services] == [SPEECH]
    json_file = tmp_path / "agent.json"
    json_file.write_text(json.dumps({"families": {}, "services": []}), encoding="utf-8")
    assert load_agent_settings(json_file).release_root == "/opt/lw"


def test_a_bad_or_missing_config_and_missing_broker_env_exit_2(tmp_path: Path) -> None:
    err = io.StringIO()
    assert agent_main(["--config", str(tmp_path / "none.toml")], env={}, err=err) == 2
    assert "cannot read the agent config" in err.getvalue()
    root = release_root(tmp_path)
    config = write_config(tmp_path, root)
    err = io.StringIO()
    assert (
        agent_main(["--config", str(config), "--once"], env={"LW_BROKER_URL": "https://b"}, err=err)
        == 2
    )
    assert "LW_BROKER_TOKEN is not set" in err.getvalue()


def broker_transport(
    seen: list[tuple[str, str]], bodies: list[dict[str, object]] | None = None
) -> httpx.MockTransport:
    def answer(request: httpx.Request) -> httpx.Response:
        seen.append((request.url.path, request.headers["authorization"]))
        if bodies is not None:
            bodies.append(json.loads(request.content or b"{}"))
        if request.url.path == "/v1/hosts/register":
            return httpx.Response(
                200,
                json={"host_id": "h1", "services": [SPEECH], "lease_ms": 60000, "beat_seconds": 5},
            )
        return httpx.Response(200, json={"drain": False})

    return httpx.MockTransport(answer)


async def test_run_agent_once_registers_beats_and_spawns_with_the_broker_token(
    tmp_path: Path,
) -> None:
    root = release_root(tmp_path)
    settings = load_agent_settings(write_config(tmp_path, root))
    seen: list[tuple[str, str]] = []
    bodies: list[dict[str, object]] = []
    spawner = FakeSpawner()
    env = {"LW_BROKER_URL": "https://broker.example.com", "LW_BROKER_TOKEN": "lwb.h1.secret"}
    agent = await run_agent(
        settings,
        env,
        once=True,
        transport=broker_transport(seen, bodies),
        spawner=spawner,
        vram=lambda: VramReading(81_920, 40_000),
    )
    assert seen == [
        ("/v1/hosts/register", "Bearer lwb.h1.secret"),
        ("/v1/hosts/beat", "Bearer lwb.h1.secret"),
    ]
    assert bodies[1]["vram_total_mb"] == 81_920
    assert bodies[1]["vram_free_mb"] == 40_000
    assert [p.spec.service for p in spawner.processes] == [SPEECH]
    assert spawner.processes[0].spec.env["LW_RELEASE_ROOT"] == str(root)
    assert agent.running.code == CODE_A
    assert (tmp_path / "state" / "broker-beat").exists()


async def test_run_agent_marks_each_replica_with_its_state_folder_and_run(
    tmp_path: Path,
) -> None:
    root = release_root(tmp_path)
    settings = load_agent_settings(write_config(tmp_path, root))
    spawner = FakeSpawner()
    env = {"LW_BROKER_URL": "https://broker.example.com", "LW_BROKER_TOKEN": "lwb.h1.secret"}
    agent = await run_agent(
        settings,
        env,
        once=True,
        transport=broker_transport([]),
        spawner=spawner,
        vram=lambda: VramReading(81_920, 40_000),
        processes=FakeProcessTable(),
    )
    assert agent.reaper is not None
    replica_env = spawner.processes[0].spec.env
    assert replica_env[AGENT_ENV] == str(tmp_path / "state")
    assert replica_env[RUN_ENV] == agent.reaper.run


async def test_a_new_release_restarts_every_replica_on_the_new_code(tmp_path: Path) -> None:
    root = release_root(tmp_path)
    (root / "releases" / CODE_B).mkdir()
    settings = AgentSettings.model_validate(
        {
            "families": {"speech": "/opt/svc/speech/bin/python"},
            "services": [
                {"name": SPEECH, "family": "speech", "entry": "app.speech:serve", "replicas": 2}
            ],
            "stateDir": str(tmp_path / "state"),
            "releaseRoot": str(root),
        }
    )
    spawner = FakeSpawner()
    agent = HostAgent(FakeBrokerClient([SPEECH]), spawner, settings)
    await agent.start()
    await agent.tick()
    assert (await agent.tick()).released is None

    # gpu-image swaps current: a new link renamed over the old one.
    (root / "next").symlink_to(root / "releases" / CODE_B)
    (root / "next").rename(root / "current")
    result = await agent.tick()
    assert result.released == CODE_B
    assert [p.signals for p in spawner.processes] == [["TERM"], ["TERM"]]

    for p in spawner.processes:
        p.exit_code = 0
    result = await agent.tick()
    assert sorted(result.exited) == [f"{SPEECH}#0", f"{SPEECH}#1"]
    assert sorted(result.spawned) == [f"{SPEECH}#0", f"{SPEECH}#1"]
    assert result.released is None


def test_host_provider_reads_the_platform_env() -> None:
    runpod, pod = host_provider({"RUNPOD_POD_ID": "pod-7", "RUNPOD_API_KEY": "rp-key"})
    assert isinstance(runpod, RunpodGpuProvider)
    assert pod == "pod-7"
    vast, instance = host_provider({"CONTAINER_ID": "991", "CONTAINER_API_KEY": "va-key"})
    assert isinstance(vast, VastGpuProvider)
    assert instance == "991"
    _, forced = host_provider(
        {"LW_GPU_PROVIDER": "vast", "LW_MACHINE_ID": "5", "CONTAINER_API_KEY": "k"}
    )
    assert forced == "5"
    with pytest.raises(LaunchwrightError, match="LW_GPU_PROVIDER") as unknown:
        host_provider({})
    assert unknown.value.code == "gpu.host.provider"
    with pytest.raises(LaunchwrightError, match="RUNPOD_API_KEY is not set"):
        host_provider({"RUNPOD_POD_ID": "pod-7"})


class LabGpuProvider(FakeGpuProvider):
    """A provider of a project with no built-in name. Its machines carry LAB_MACHINE and LAB_KEY."""

    host_keys = HostKeys("LAB_MACHINE", "LAB_KEY")

    def __init__(self, cfg: Mapping[str, Any], *, transport: object = None) -> None:
        super().__init__()
        self.api_key = cfg["apiKey"]


def test_host_provider_finds_a_provider_by_the_host_keys_it_declares() -> None:
    providers = {**GpuFleetManager.drivers, "lab": LabGpuProvider}
    lab, machine = host_provider({"LAB_MACHINE": "m-3", "LAB_KEY": "lab-key"}, providers=providers)
    assert isinstance(lab, LabGpuProvider)
    assert (lab.api_key, machine) == ("lab-key", "m-3")
    with pytest.raises(LaunchwrightError, match="LW_GPU_PROVIDER to runpod or vast or lab"):
        host_provider({}, providers=providers)


def test_the_watchdog_destroys_its_pod_after_the_deadline(tmp_path: Path) -> None:
    root = release_root(tmp_path)
    settings = load_agent_settings(write_config(tmp_path, root))
    deleted: list[tuple[str, str]] = []

    def answer(request: httpx.Request) -> httpx.Response:
        deleted.append((request.method + " " + request.url.path, request.headers["authorization"]))
        return httpx.Response(200, json={})

    now = [1_000_000.0]
    env = {"RUNPOD_POD_ID": "pod-7", "RUNPOD_API_KEY": "rp-key"}
    watchdog = build_watchdog(
        settings, env, transport=httpx.MockTransport(answer), clock=lambda: now[0]
    )
    assert not watchdog.check().destroy
    now[0] += 91  # 91 s of silence plus the 30 s check reach the 120 s deadline
    verdict = watchdog.check()
    assert verdict.destroy
    assert watchdog.destroyed
    assert deleted == [("DELETE /v2/pods/pod-7", "Bearer rp-key")]


def test_watchdog_main_once_and_its_exit_codes(tmp_path: Path) -> None:
    root = release_root(tmp_path)
    config = write_config(tmp_path, root)
    err = io.StringIO()
    assert watchdog_main(["--config", str(config), "--once"], env={}, err=err) == 2
    assert "LW_GPU_PROVIDER" in err.getvalue()
    calls: list[str] = []
    transport = httpx.MockTransport(
        lambda r: calls.append(r.method) or httpx.Response(200, json={})
    )
    env = {"CONTAINER_ID": "991", "CONTAINER_API_KEY": "va-key"}
    assert (
        watchdog_main(
            ["--config", str(config), "--once"], env=env, err=io.StringIO(), transport=transport
        )
        == 0
    )
    assert calls == []
    assert DESTROYED_EXIT == 3
