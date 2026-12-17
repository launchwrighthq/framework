"""The orphan reaper on real processes and the real ``/proc``.

The reaper runs in a child interpreter: the test guards refuse a read of ``/proc`` in the test
process."""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

from launchwright.gpu.agent import AGENT_ENV, RUN_ENV, SERVICE_ENV

from ....support.children import Children, ended

#: A replica of an earlier run: it starts an engine child in its own group, without the marker.
ORPHAN = (
    "import signal, subprocess, sys\n"
    "engine = subprocess.Popen([sys.executable, '-c', 'import signal; signal.pause()'], env={})\n"
    "print(engine.pid, flush=True)\n"
    "signal.pause()\n"
)
PAUSE = "import signal; signal.pause()\n"
REAPER = (
    "import asyncio, dataclasses, json, sys\n"
    "from launchwright.gpu.agent import LinuxProcessTable, OrphanReaper\n"
    "reaper = OrphanReaper(LinuxProcessTable(), sys.argv[1], grace=10.0, run='new')\n"
    "print(json.dumps([dataclasses.asdict(r) for r in asyncio.run(reaper.reap())]))\n"
)


def test_ends_the_replica_group_of_an_earlier_run_and_spares_the_current_run(
    tmp_path: Path, children: Children
) -> None:
    key = str(tmp_path / "state")
    path = {"PATH": os.defpath}
    orphan = children.start(ORPHAN, {**path, AGENT_ENV: key, RUN_ENV: "old", SERVICE_ENV: "s"})
    assert orphan.stdout is not None
    engine = children.watch(int(orphan.stdout.readline()))
    leader = children.watch(orphan.pid)
    current = children.watch(children.start(PAUSE, {**path, AGENT_ENV: key, RUN_ENV: "new"}).pid)

    reaper = subprocess.run(
        [sys.executable, "-c", REAPER, key], env=path, capture_output=True, check=True
    )

    reaped = [{"pid": orphan.pid, "group": orphan.pid, "services": "s", "forced": False}]
    assert json.loads(reaper.stdout) == reaped
    assert ended(leader, 20.0)
    assert ended(engine, 20.0)
    assert not ended(current, 0.0)
