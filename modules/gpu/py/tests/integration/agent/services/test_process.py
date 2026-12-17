"""The subprocess spawner of the host agent: a real child process in its own process group."""

from __future__ import annotations

import os
import sys
from pathlib import Path

from launchwright.gpu.agent import ReplicaSpec, SubprocessSpawner

from ....support.children import Children, ended


def test_the_subprocess_spawner_runs_the_entry_in_a_process_group(tmp_path: Path) -> None:
    progress = tmp_path / "progress" / "probe-0"
    spawner = SubprocessSpawner({"PATH": os.defpath, "PYTHONPATH": str(tmp_path)})
    (tmp_path / "probe_entry.py").write_text(
        "import os, pathlib\n"
        "def serve():\n"
        "    pathlib.Path(os.environ['LW_REPLICA_PROGRESS']).write_text('1')\n",
        encoding="utf-8",
    )
    spec = ReplicaSpec("probe.run", 0, sys.executable, "probe_entry:serve", {}, progress)
    process = spawner.spawn(spec)
    assert isinstance(process.pid, int)
    sub = getattr(process, "process")  # noqa: B009 - the SubprocessReplica field
    assert sub.wait(timeout=20) == 0
    assert process.poll() == 0
    assert process.busy()
    assert process.progress_at() is not None
    process.kill()


def test_a_shared_replica_reads_each_of_its_services_from_its_env(tmp_path: Path) -> None:
    seen = tmp_path / "services.txt"
    spawner = SubprocessSpawner({"PATH": os.defpath, "PYTHONPATH": str(tmp_path)})
    (tmp_path / "shared_entry.py").write_text(
        "import os, pathlib, sys\n"
        "from launchwright.gpu.agent import replica_services\n"
        "def serve():\n"
        "    single = os.environ.get('LW_REPLICA_SERVICE', '-')\n"
        "    pathlib.Path(sys.argv[2]).write_text(','.join(replica_services()) + ' ' + single)\n",
        encoding="utf-8",
    )
    spec = ReplicaSpec(
        "gpu.image",
        0,
        sys.executable,
        "shared_entry:serve",
        args=(str(seen),),
        services=("gpu.image", "gpu.image_edit"),
    )
    process = spawner.spawn(spec)
    sub = getattr(process, "process")  # noqa: B009 - the SubprocessReplica field
    assert sub.wait(timeout=20) == 0
    assert seen.read_text(encoding="utf-8") == "gpu.image,gpu.image_edit -"


#: An agent that spawns one replica on its main thread, prints its pid and waits.
AGENT = (
    "import os, signal, sys\n"
    "from launchwright.gpu.agent import ReplicaSpec, SubprocessSpawner\n"
    "spawner = SubprocessSpawner({'PATH': os.defpath})\n"
    "replica = spawner.spawn(ReplicaSpec('probe.run', 0, sys.executable, 'signal:pause'))\n"
    "print(replica.pid, flush=True)\n"
    "signal.pause()\n"
)


def test_a_replica_ends_when_its_agent_is_killed(children: Children) -> None:
    agent = children.start(AGENT, {"PATH": os.defpath})
    assert agent.stdout is not None
    replica = children.watch(int(agent.stdout.readline()))
    agent.kill()
    assert ended(replica, 20.0)
