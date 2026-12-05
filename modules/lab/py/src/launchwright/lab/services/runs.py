"""``lw-lab run``: a model run or a Python data run of one experiment, into one run folder."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal

from launchwright.kernel import Clock, LaunchwrightError
from launchwright.llm import LlmManager

from ..settings import LabSettings
from .data_run import StorageReader, data_language, data_result, load_input, run_data
from .files import experiment_dir, read_meta
from .flags import RunFlags
from .ledger import RUNS, RunFolder, iso, open_run, request_stop
from .metrics import model_result, regressions
from .model_plan import dry_run_lines, plan_model
from .model_run import ModelRun, run_units
from .scorers import scorer_for

EXIT_REGRESSED = 1
EXIT_REFUSED = 2
EXIT_STOPPED = 3

type State = Literal["finished", "stopped", "regressed", "dry-run"]
_CODES: dict[State, int] = {
    "finished": 0,
    "dry-run": 0,
    "regressed": EXIT_REGRESSED,
    "stopped": EXIT_STOPPED,
}


@dataclass(frozen=True)
class RunOutcome:
    run_id: str | None
    state: State

    @property
    def code(self) -> int:
        return _CODES[self.state]


@dataclass
class RunDeps:
    """``commit`` is the short commit of the project. ``out`` gets each progress line."""

    clock: Clock
    commit: str
    out: Callable[[str], None]
    manager: LlmManager | None = None
    settings: LabSettings = field(default_factory=LabSettings)
    read_storage: StorageReader | None = None


def _finish(run: RunFolder, result: dict[str, Any], stop: str | None, deps: RunDeps) -> None:
    doc = {**run.read(), "result": result}
    if stop is None:
        doc["finishedAt"] = iso(deps.clock.now())
    run.write(doc)
    if stop == "cap":
        deps.out(f"run {run.id} stopped: its total reached --max-usd")
    elif stop == "marker":
        deps.out(f"run {run.id} stopped at the stop marker")


async def _data(folder: Path, ids: list[str], flags: RunFlags, deps: RunDeps) -> RunOutcome:
    if data_language(folder, ids) == "ts":
        raise LaunchwrightError(
            "lab.run.language", "TS data variants run in lw lab run, not lw-lab"
        )
    if flags.dry_run:
        for vid in ids:
            deps.out(f"variant {vid}: 1 unit, USD 0.0000 (a data run calls no provider)")
        return RunOutcome(None, "dry-run")
    data = load_input(folder, deps.read_storage)
    run, resumed = open_run(
        folder, commit=deps.commit, variants=ids, flags=flags.record(), now=deps.clock.now()
    )
    deps.out(f"run {run.id} {'resumed' if resumed else 'started'}")
    stop = await run_data(folder, run, ids, data, deps.clock)
    _finish(run, data_result(run.records(), ids), stop, deps)
    return RunOutcome(run.id, "stopped" if stop else "finished")


def _baseline(folder: Path, run_id: str | None) -> list[dict[str, Any]] | None:
    if run_id is None:
        return None
    base = RunFolder(folder / RUNS / run_id)
    if not (base.dir / "records.jsonl").is_file():
        raise LaunchwrightError(
            "lab.baseline.missing", f"baseline run {run_id} has no records.jsonl"
        )
    return base.records()


async def _model(
    folder: Path, ids: list[str], scorer: str, flags: RunFlags, deps: RunDeps
) -> RunOutcome:
    plan = await plan_model(
        folder,
        ids,
        scorer=scorer,
        flags=flags,
        manager=deps.manager,
        settings=deps.settings,
        at=deps.clock.now(),
    )
    baseline = _baseline(folder, flags.baseline)
    if flags.dry_run:
        for line in dry_run_lines(plan, folder):
            deps.out(line)
        return RunOutcome(None, "dry-run")
    if plan.failures:
        raise LaunchwrightError("lab.cost.gate", "; ".join(plan.failures))
    run, resumed = open_run(
        folder, commit=deps.commit, variants=ids, flags=flags.record(), now=deps.clock.now()
    )
    deps.out(f"run {run.id} {'resumed' if resumed else 'started'}")
    m = ModelRun(
        folder,
        run,
        plan.variants,
        plan.payers,
        plan.cases,
        plan.levels,
        scorer_for(scorer, folder, deps.manager, plan.judge),
        deps.manager,
        plan.task,
        deps.clock,
        flags.max_usd,
        deps.out,
    )
    stop = await run_units(m)
    records = run.records()
    result = model_result(records, ids, list(plan.levels))
    regressed: list[dict[str, str]] = []
    if stop is None and baseline is not None and flags.baseline is not None:
        regressed = regressions(records, baseline, plan.levels[0])
        result["baseline"] = {"runId": flags.baseline, "regressed": regressed}
        for r in regressed:
            case, variant, base = r["case"], r["variant"], flags.baseline
            deps.out(f"regressed: case {case} variant {variant} passed in {base} and fails now")
    _finish(run, result, stop, deps)
    return RunOutcome(run.id, "stopped" if stop else "regressed" if regressed else "finished")


async def run_experiment(root: Path, slug: str, flags: RunFlags, deps: RunDeps) -> RunOutcome:
    """Runs the experiment ``lab/<slug>``. A refusal raises before the first call."""
    folder = experiment_dir(root, slug)
    meta = read_meta(folder)
    ids = [v.id for v in meta.variants or []]
    if meta.type == "data":
        return await _data(folder, ids, flags, deps)
    if meta.type == "model" and meta.scorer is not None:
        return await _model(folder, ids, meta.scorer, flags, deps)
    raise LaunchwrightError(
        "lab.run.type", f"experiment {slug} has type {meta.type}, which has no runs"
    )


def stop_experiment(root: Path, slug: str) -> str:
    """Writes the stop marker of the newest unfinished run of ``lab/<slug>`` and gives its id."""
    return request_stop(experiment_dir(root, slug))
