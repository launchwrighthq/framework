"""The VRAM reading of the beat: nvidia-smi first, torch in a child, a cache."""

from __future__ import annotations

import asyncio
import subprocess
import sys
import threading
import types
from pathlib import Path

import pytest
from launchwright.gpu.agent import (
    AgentSettings,
    HostAgent,
    VramReader,
    VramReading,
    parse_nvidia_smi,
)
from launchwright.gpu.agent.services.vram import TORCH_PROBE
from launchwright.gpu.testing import FakeBrokerClient, FakeSpawner
from launchwright.testing import FakeClock

MIB = 1 << 20


class Tools:
    """Answers ``nvidia-smi`` and the torch probe; ``None`` makes the tool missing."""

    def __init__(self, smi: str | None, torch: str | None) -> None:
        self.smi = smi
        self.torch = torch
        self.calls: list[str] = []

    def __call__(self, argv: list[str]) -> subprocess.CompletedProcess[str]:
        tool = "smi" if argv[0] == "nvidia-smi" else "torch"
        self.calls.append(tool)
        out = self.smi if tool == "smi" else self.torch
        if out is None:
            raise FileNotFoundError(argv[0])
        return subprocess.CompletedProcess(argv, 0, out, "")


class Ticks:
    def __init__(self) -> None:
        self.now = 0.0

    def __call__(self) -> float:
        return self.now


def test_parse_sums_the_rows_of_every_gpu() -> None:
    assert parse_nvidia_smi("81920, 40000\n81920, 1\n") == VramReading(163840, 40001)
    assert parse_nvidia_smi("24576, 20000\n") == VramReading(24576, 20000)


def test_parse_gives_no_reading_for_prose_an_unreadable_row_or_nothing() -> None:
    assert parse_nvidia_smi("NVIDIA-SMI has failed\n") == VramReading()
    assert parse_nvidia_smi("81920, 40000\n[N/A], [N/A]\n") == VramReading()
    assert parse_nvidia_smi("\n") == VramReading()


def test_the_torch_probe_sums_every_device(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    rows = {0: (30 * MIB, 80 * MIB), 1: (10 * MIB, 24 * MIB)}
    cuda = types.SimpleNamespace(
        is_available=lambda: True,
        device_count=lambda: len(rows),
        mem_get_info=lambda index: rows[index],
    )
    monkeypatch.setitem(sys.modules, "torch", types.SimpleNamespace(cuda=cuda))
    exec(TORCH_PROBE, {})
    assert capsys.readouterr().out.split() == [str(104 * MIB), str(40 * MIB)]


def test_nvidia_smi_answers_first() -> None:
    tools = Tools("24576, 20000\n", None)
    assert VramReader(run=tools)() == VramReading(24576, 20000)
    assert tools.calls == ["smi"]


def test_torch_answers_without_nvidia_smi_and_stays_for_the_ttl() -> None:
    tools, ticks = Tools(None, f"{80 * 1024 * MIB} {30 * 1024 * MIB}\n"), Ticks()
    reader = VramReader(run=tools, clock=ticks, ttl=60)
    assert reader() == VramReading(81920, 30720)
    ticks.now = 59
    reader()
    assert tools.calls == ["smi", "torch", "smi"]
    ticks.now = 61
    reader()
    assert tools.calls[-1] == "torch"


def test_a_host_where_torch_sees_no_gpu_stops_asking() -> None:
    tools = Tools(None, None)
    reader = VramReader(run=tools)
    assert reader() == VramReading()
    assert reader() == VramReading()
    assert tools.calls == ["smi", "torch", "smi"]


async def test_each_beat_carries_the_reading(tmp_path: Path) -> None:
    settings = AgentSettings.model_validate(
        {"families": {}, "services": [], "stateDir": str(tmp_path)}
    )
    client = FakeBrokerClient([])
    agent = HostAgent(
        client, FakeSpawner(), settings, clock=FakeClock(), vram=lambda: VramReading(81920, 512)
    )
    await agent.start()
    await agent.tick()
    assert client.vram == [VramReading(81920, 512)]


#: The longest wait of the reader below for the loop. It ends only a run with the defect.
LOOP_WAIT_SECONDS = 30.0


async def test_the_vram_reading_leaves_the_event_loop_free(tmp_path: Path) -> None:
    settings = AgentSettings.model_validate(
        {"families": {}, "services": [], "stateDir": str(tmp_path)}
    )
    loop_ran = threading.Event()

    def reading() -> VramReading:
        # The loop sets loop_ran. A read on the loop thread blocks the loop and waits in vain.
        return VramReading(81920, 512) if loop_ran.wait(LOOP_WAIT_SECONDS) else VramReading()

    client = FakeBrokerClient([])
    agent = HostAgent(client, FakeSpawner(), settings, clock=FakeClock(), vram=reading)
    await agent.start()
    tick = asyncio.ensure_future(agent.tick())
    asyncio.get_running_loop().call_soon(loop_ran.set)
    assert (await tick).beat
    assert client.vram == [VramReading(81920, 512)]
