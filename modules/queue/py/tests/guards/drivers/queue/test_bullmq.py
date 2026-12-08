"""The TS and the Python ``bullmq`` drivers run the Lua scripts of two packages on the same Redis
keys. A script that differs corrupts a queue with no error, so both pins move in one commit."""

import importlib.util
import json
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).parents[7]
SCRIPT = ROOT / "modules" / "queue" / "ts" / "tests" / "support" / "ts-bullmq.mts"
COMMENT = re.compile(r"--\[(=*)\[.*?\]\1\]|--[^\n]*", re.DOTALL)


def code(lua: str) -> list[str]:
    """The script without comments, blank lines and the indent of each line."""
    lines = (line.strip() for line in COMMENT.sub("", lua).splitlines())
    return [line for line in lines if line]


def node_scripts() -> dict[str, str]:
    done = subprocess.run(
        ["node", "--import", "tsx", str(SCRIPT), "scripts"],
        cwd=ROOT,
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
    )
    assert done.returncode == 0, done.stderr
    found: dict[str, str] = json.loads(done.stdout.strip().splitlines()[-1])
    return found


def python_scripts() -> dict[str, str]:
    spec = importlib.util.find_spec("bullmq")
    assert spec is not None
    assert spec.submodule_search_locations is not None
    commands = Path(next(iter(spec.submodule_search_locations))) / "commands"
    return {path.name: path.read_text() for path in commands.glob("*.lua")}


def test_runs_the_same_redis_scripts_in_node_and_python_bullmq() -> None:
    node, python = node_scripts(), python_scripts()
    both = sorted(node.keys() & python.keys())
    problems = [
        *(f"differs: {n}" for n in both if code(node[n]) != code(python[n])),
        *(f"only in Node bullmq: {n}" for n in sorted(node.keys() - python.keys())),
        *(f"only in Python bullmq: {n}" for n in sorted(python.keys() - node.keys())),
    ]
    assert problems == [], "\n".join(problems)
    assert len(python) > 0
