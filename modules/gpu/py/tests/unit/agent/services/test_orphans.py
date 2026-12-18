"""The orphan reaper of the host agent on a fake process table and a fake ``/proc`` tree."""

from __future__ import annotations

import asyncio
import logging
from pathlib import Path

import pytest
from launchwright.gpu.agent import (
    AGENT_ENV,
    RUN_ENV,
    SERVICE_ENV,
    SERVICES_ENV,
    HostProcess,
    LinuxProcessTable,
    OrphanReaper,
    Reaped,
)
from launchwright.gpu.testing import FakeProcessTable
from launchwright.testing import FakeClock

KEY = "/srv/lw-gpu-host"
OLD = {AGENT_ENV: KEY, RUN_ENV: "old"}


def reaper(table: FakeProcessTable, clock: FakeClock | None = None) -> OrphanReaper:
    return OrphanReaper(table, KEY, grace=10.0, run="new", clock=clock or FakeClock())


async def test_ends_each_process_group_of_an_earlier_run_and_spares_the_rest(
    caplog: pytest.LogCaptureFixture,
) -> None:
    table = FakeProcessTable(
        rows=[
            HostProcess(200, 200, {**OLD, SERVICE_ENV: "speech.transcribe"}),
            # An engine child of the old replica: no marker, same group.
            HostProcess(201, 200, {}),
            HostProcess(300, 300, {**OLD, SERVICES_ENV: "gpu.image,gpu.edit"}),
            HostProcess(400, 400, {AGENT_ENV: KEY, RUN_ENV: "new"}),
            HostProcess(500, 500, {AGENT_ENV: "/srv/other-agent", RUN_ENV: "old"}),
            HostProcess(600, 600, {}),
        ]
    )
    with caplog.at_level(logging.WARNING, logger="launchwright.gpu.agent"):
        reaped = await reaper(table).reap()
    assert reaped == [
        Reaped(200, 200, "speech.transcribe", forced=False),
        Reaped(300, 300, "gpu.image,gpu.edit", forced=False),
    ]
    assert table.signals == [("group", 200, "SIGTERM"), ("group", 300, "SIGTERM")]
    assert [p.pid for p in table.rows] == [400, 500, 600]
    lines = [(r.getMessage(), getattr(r, "pid", None)) for r in caplog.records]
    assert lines == [
        ("ended a replica of an earlier agent run", 200),
        ("ended a replica of an earlier agent run", 300),
    ]


async def test_kills_a_group_that_outlives_the_grace() -> None:
    clock = FakeClock()
    table = FakeProcessTable(rows=[HostProcess(200, 200, OLD)], stubborn={200})
    task = asyncio.ensure_future(reaper(table, clock).reap())
    await clock.advance(9.0)
    assert table.signals == [("group", 200, "SIGTERM")]
    await clock.advance(2.0)
    assert await task == [Reaped(200, 200, None, forced=True)]
    assert table.signals == [("group", 200, "SIGTERM"), ("group", 200, "SIGKILL")]
    assert table.rows == []


async def test_signals_an_orphan_in_the_group_of_the_agent_alone() -> None:
    table = FakeProcessTable(rows=[HostProcess(200, 100, OLD), HostProcess(100, 100, OLD)])
    reaped = await reaper(table).reap()
    assert reaped == [Reaped(200, None, None, forced=False)]
    assert table.signals == [("pid", 200, "SIGTERM")]
    assert [p.pid for p in table.rows] == [100]


async def test_signals_nothing_without_an_orphan() -> None:
    table = FakeProcessTable(rows=[HostProcess(400, 400, {AGENT_ENV: KEY, RUN_ENV: "new"})])
    assert await reaper(table).reap() == []
    assert table.signals == []


def write_process(root: Path, pid: int, stat: bytes, environ: bytes) -> None:
    folder = root / str(pid)
    folder.mkdir()
    (folder / "stat").write_bytes(stat)
    (folder / "environ").write_bytes(environ)


def test_reads_the_group_and_env_of_each_live_process(tmp_path: Path) -> None:
    environ = b"LW_GPU_AGENT=/k\0LW_GPU_AGENT_RUN=r\0"
    write_process(tmp_path, 7, b"7 (a (b) c) S 1 42 42 0", environ)
    write_process(tmp_path, 8, b"8 (gone) Z 7 42 42 0", b"")
    (tmp_path / "self").mkdir()
    table = LinuxProcessTable(tmp_path)
    assert table.processes() == [HostProcess(7, 42, {AGENT_ENV: "/k", RUN_ENV: "r"})]

