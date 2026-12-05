import json
from pathlib import Path
from typing import Any

import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.lab import RunFlags, run_experiment
from launchwright.lab.services.runs import RunDeps, stop_experiment
from launchwright.lab.settings import LabSettings
from launchwright.llm import ChatCall, FakeChatDriver, LlmManager
from launchwright.testing import FakeClock

from ...support.lab_project import COMMIT, fake_manager, make_meta, model_project, write_files

LOCAL = {"local": {"driver": "fake", "defaultModel": "fake-small"}}
REMOTE = {"paid": {"driver": "remote", "defaultModel": "big"}}
# The fake driver answers "Fake answer to: <input>" when no reply is queued.
CASES = [
    {"id": "c1", "input": "hi", "expected": "Fake answer to: hi"},
    {"id": "c2", "input": "yo", "expected": "something else"},
    {"id": "c3", "input": "ok", "expected": "Fake answer to: ok"},
]


def deps(manager: LlmManager | None, clock: FakeClock, lines: list[str], **kw: Any) -> RunDeps:
    return RunDeps(clock=clock, commit=COMMIT, out=lines.append, manager=manager, **kw)


def run_json(root: Path, run_id: str) -> dict[str, Any]:
    return dict(json.loads((root / "lab/reply/runs" / run_id / "run.json").read_text()))


def units(root: Path, run_id: str) -> list[str]:
    text = (root / "lab/reply/runs" / run_id / "records.jsonl").read_text()
    return [json.loads(line)["unit"] for line in text.splitlines()]


async def test_writes_score_latency_tokens_and_usd_per_variant(tmp_path: Path) -> None:
    variants = [
        {"id": "a", "profile": "local"},
        {"id": "b", "profile": "local", "prompt": "Be brief."},
    ]
    model_project(tmp_path, CASES, variants)
    driver = FakeChatDriver()
    got = await run_experiment(
        tmp_path, "reply", RunFlags(), deps(fake_manager(driver, LOCAL), FakeClock(), [])
    )
    assert (got.state, got.code) == ("finished", 0)
    metrics = run_json(tmp_path, str(got.run_id))["result"]["variants"]["a"]
    assert metrics["passRate"] == 2 / 3
    assert metrics["failureRate"] == 0
    assert metrics["latencyP50Ms"] == 0
    assert metrics["usdPerCall"] == 0
    # The fake counts a token per 4 characters: 1 in per input, 5 out per "Fake answer to: xx".
    assert (metrics["tokensIn"], metrics["tokensOut"]) == (3, 15)
    assert set(run_json(tmp_path, str(got.run_id))["result"]["variants"]) == {"a", "b"}


async def test_resumes_at_case_three_after_a_stop_after_two_cases(tmp_path: Path) -> None:
    model_project(tmp_path, CASES, [{"id": "a", "profile": "local"}])

    def second(call: ChatCall) -> dict[str, Any]:
        stop_experiment(tmp_path, "reply")
        return {"text": "two"}

    driver = FakeChatDriver(replies=[{"text": "one"}, second])
    manager = fake_manager(driver, LOCAL)
    first = await run_experiment(tmp_path, "reply", RunFlags(), deps(manager, FakeClock(), []))
    assert (first.state, first.code) == ("stopped", 3)
    assert units(tmp_path, str(first.run_id)) == ["a@1/c1", "a@1/c2"]
    again = await run_experiment(tmp_path, "reply", RunFlags(), deps(manager, FakeClock(), []))
    assert again.run_id == first.run_id
    assert units(tmp_path, str(again.run_id)) == ["a@1/c1", "a@1/c2", "a@1/c3"]
    assert len(driver.calls) == 3
    assert "finishedAt" in run_json(tmp_path, str(again.run_id))


async def test_exits_one_and_names_a_case_that_passed_in_the_baseline(tmp_path: Path) -> None:
    model_project(tmp_path, CASES[:1], [{"id": "a", "profile": "local"}])
    driver = FakeChatDriver()
    manager = fake_manager(driver, LOCAL)
    clock = FakeClock("2026-11-24T15:30:00Z")
    base = await run_experiment(tmp_path, "reply", RunFlags(), deps(manager, clock, []))
    driver.push({"text": "a wrong reply"})
    clock.step(60)
    lines: list[str] = []
    got = await run_experiment(
        tmp_path, "reply", RunFlags(baseline=base.run_id), deps(manager, clock, lines)
    )
    assert (got.state, got.code) == ("regressed", 1)
    assert run_json(tmp_path, str(got.run_id))["result"]["baseline"] == {
        "runId": base.run_id,
        "regressed": [{"case": "c1", "variant": "a"}],
    }
    assert f"regressed: case c1 variant a passed in {base.run_id} and fails now" in lines


async def test_refuses_a_remote_profile_without_allow_network(tmp_path: Path) -> None:
    model_project(
        tmp_path,
        CASES,
        [{"id": "a", "profile": "paid", "price": {"in_per_1m": 1, "out_per_1m": 2}}],
    )
    driver = FakeChatDriver()
    with pytest.raises(LaunchwrightError) as info:
        await run_experiment(
            tmp_path, "reply", RunFlags(), deps(fake_manager(driver, REMOTE), FakeClock(), [])
        )
    assert info.value.code == "lab.cost.gate"
    assert "variant a calls profile paid (driver remote) outside this machine" in info.value.message
    assert "pass --max-usd" in info.value.message
    assert driver.calls == []


async def test_names_a_paid_variant_that_has_no_price(tmp_path: Path) -> None:
    model_project(tmp_path, CASES, [{"id": "a", "profile": "paid"}])
    driver = FakeChatDriver()
    flags = RunFlags(allow_network=True, max_usd=1.0)
    with pytest.raises(LaunchwrightError) as info:
        await run_experiment(
            tmp_path, "reply", flags, deps(fake_manager(driver, REMOTE), FakeClock(), [])
        )
    assert "variant a has no price" in info.value.message
    assert driver.calls == []


async def test_dry_run_prints_the_estimate_and_calls_nothing(tmp_path: Path) -> None:
    # One case of 2 characters gives 1 token in; max_tokens 1000 is the output estimate.
    variants = [
        {
            "id": "a",
            "profile": "paid",
            "params": {"max_tokens": 1000},
            "price": {"in_per_1m": 0, "out_per_1m": 10},
        }
    ]
    model_project(tmp_path, CASES[:1], variants)
    driver = FakeChatDriver()
    lines: list[str] = []
    got = await run_experiment(
        tmp_path,
        "reply",
        RunFlags(dry_run=True),
        deps(fake_manager(driver, REMOTE), FakeClock(), lines),
    )
    assert got.state == "dry-run"
    assert lines[0] == "variant a: 1 unit, 1 tokens in, 1000 out, USD 0.0100"
    assert any(line.startswith("refused: variant a calls profile paid") for line in lines)
    assert driver.calls == []
    assert not (tmp_path / "lab/reply/runs").exists()


async def test_stops_when_the_total_reaches_max_usd(tmp_path: Path) -> None:
    # 1 USD per input token: the first call alone passes the cap of 0.5.
    variants = [{"id": "a", "profile": "paid", "price": {"in_per_1m": 1_000_000, "out_per_1m": 0}}]
    model_project(tmp_path, CASES, variants)
    driver = FakeChatDriver()
    flags = RunFlags(allow_network=True, max_usd=0.5)
    lines: list[str] = []
    got = await run_experiment(
        tmp_path, "reply", flags, deps(fake_manager(driver, REMOTE), FakeClock(), lines)
    )
    assert (got.state, len(driver.calls)) == ("stopped", 1)
    assert run_json(tmp_path, str(got.run_id))["result"]["totalUsd"] >= 0.5
    assert f"run {got.run_id} stopped: its total reached --max-usd" in lines


async def test_judges_each_output_with_the_judge_profile(tmp_path: Path) -> None:
    meta = make_meta(scorer="judge")
    model_project(
        tmp_path, CASES[:1], [{"id": "a", "profile": "local"}], meta=meta, rubric_md="Grade it."
    )
    driver = FakeChatDriver()
    settings = LabSettings(judge_profile="local")
    got = await run_experiment(
        tmp_path,
        "reply",
        RunFlags(),
        deps(fake_manager(driver, LOCAL), FakeClock(), [], settings=settings),
    )
    record = json.loads(
        (tmp_path / "lab/reply/runs" / str(got.run_id) / "records.jsonl").read_text()
    )
    # The fake answers a schema call with the sample of the schema.
    assert (record["score"], record["passed"], record["why"]) == (0, False, "sample")
    assert driver.calls[1].system == "Grade it."


async def test_runs_the_task_file_and_prices_its_tokens(tmp_path: Path) -> None:
    task = (
        "from launchwright.lab import TaskOutput\n"
        "def run(variant, case):\n"
        "    return TaskOutput(case['input'].upper(), tokens_in=1_000_000, tokens_out=0)\n"
    )
    variants = [{"id": "a", "profile": "paid", "price": {"in_per_1m": 0.5, "out_per_1m": 0}}]
    model_project(tmp_path, [{"id": "c1", "input": "hi", "expected": "HI"}], variants, task_py=task)
    flags = RunFlags(allow_network=True, max_usd=1.0)
    got = await run_experiment(
        tmp_path, "reply", flags, deps(fake_manager(FakeChatDriver(), REMOTE), FakeClock(), [])
    )
    result = run_json(tmp_path, str(got.run_id))["result"]
    assert result["variants"]["a"]["passRate"] == 1
    assert result["totalUsd"] == 0.5


async def test_runs_python_data_variants_into_run_json(tmp_path: Path) -> None:
    variant = (
        "def transform(input):\n"
        "    rows = [e for e in input['events.jsonl'] if e['score'] >= {min}]\n"
        "    return {{'rows': rows, 'metrics': {{'kept': len(rows)}}}}\n"
    )
    meta = make_meta(
        type="data", variants=[{"id": "current", "name": "c"}, {"id": "a", "name": "a"}]
    )
    meta.pop("scorer")
    write_files(
        tmp_path,
        {
            "lab/rank/meta.json": meta,
            "lab/rank/input/events.jsonl": '{"score":1}\n{"score":3}\n',
            "lab/rank/variants/current.py": variant.format(min=1),
            "lab/rank/variants/a.py": variant.format(min=3),
        },
    )
    got = await run_experiment(tmp_path, "rank", RunFlags(), deps(None, FakeClock(), []))
    doc = json.loads((tmp_path / "lab/rank/runs" / str(got.run_id) / "run.json").read_text())
    assert doc["result"]["variants"] == {
        "current": {"kept": 2, "rowCount": 2},
        "a": {"kept": 1, "rowCount": 1},
    }
