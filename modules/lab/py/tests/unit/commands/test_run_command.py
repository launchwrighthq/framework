import hashlib
import io
import json
from pathlib import Path

import pytest
from launchwright.lab.commands.run_command import main

from ...support.lab_project import COMMIT, make_meta, model_project, write_files

# The llm ledger is on by default and needs db.url, which a lab test has no use for.
SETTINGS = {
    "llm": {
        "ledger": {"enabled": False},
        "profiles": {"paid": {"driver": "openai", "defaultModel": "gpt-x"}},
    }
}
CASES = [{"id": "c1", "input": "hi", "expected": "hello"}]


def test_prints_a_dry_run_from_stdin_settings(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    model_project(tmp_path, CASES, [{"id": "a", "profile": "paid"}])
    argv = [
        "run",
        "reply",
        "--root",
        str(tmp_path),
        "--commit",
        COMMIT,
        "--settings",
        "-",
        "--dry-run",
    ]
    assert main(argv, io.StringIO(json.dumps(SETTINGS))) == 0
    out = capsys.readouterr().out
    assert "variant a: 1 unit, 1 tokens in, 256 out, USD unknown" in out
    assert "refused: variant a has no price" in out


def test_exits_two_and_names_the_gate_that_refuses(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    model_project(tmp_path, CASES, [{"id": "a", "profile": "paid"}])
    argv = ["run", "reply", "--root", str(tmp_path), "--commit", COMMIT, "--settings", "-"]
    assert main(argv, io.StringIO(json.dumps(SETTINGS))) == 2
    assert "pass --allow-network" in capsys.readouterr().err


def test_reads_input_json_keys_from_the_input_files_of_the_settings(tmp_path: Path) -> None:
    stored = b'[{"id": 1}, {"id": 2}]'
    (tmp_path / "events.bin").write_bytes(stored)
    meta = make_meta(type="data", variants=[{"id": "current", "name": "c"}])
    meta.pop("scorer")
    sha = hashlib.sha256(stored).hexdigest()
    write_files(
        tmp_path,
        {
            "lab/rank/meta.json": meta,
            "lab/rank/input.json": {"events.json": {"key": "lab/events.json", "sha256": sha}},
            "lab/rank/variants/current.py": (
                "def transform(input):\n"
                "    return {'rows': input['events.json'], 'metrics': {}}\n"
            ),
        },
    )
    settings = {"inputFiles": {"lab/events.json": str(tmp_path / "events.bin")}}
    argv = ["run", "rank", "--root", str(tmp_path), "--commit", COMMIT, "--settings", "-"]
    assert main(argv, io.StringIO(json.dumps(settings))) == 0
    (run,) = (tmp_path / "lab/rank/runs").iterdir()
    doc = json.loads((run / "run.json").read_text())
    assert doc["result"]["variants"] == {"current": {"rowCount": 2}}
