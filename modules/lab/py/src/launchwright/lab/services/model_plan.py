"""The plan of a model run before its first call: variants, cases, payers, the cost gates and the
estimate that ``--dry-run`` prints."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Any

from launchwright.kernel import LaunchwrightError
from launchwright.llm import LlmManager

from ..settings import LabSettings
from .cost import DRY_RUN_OUT_TOKENS, Payer, estimate_usd, gate_failures, payer_of, tokens_of
from .files import function_of
from .flags import RunFlags
from .model_variants import Case, ModelVariant, as_text, load_cases, load_variants


@dataclass(frozen=True)
class ModelPlan:
    variants: list[ModelVariant]
    cases: list[Case]
    levels: tuple[int, ...]
    payers: dict[str, Payer]
    judge: Payer | None
    task: Callable[..., Any] | None
    failures: list[str]


async def _judge(
    folder: Path, scorer: str, manager: LlmManager | None, settings: LabSettings, at: datetime
) -> Payer | None:
    if scorer != "judge":
        return None
    if settings.judge_profile is None:
        raise LaunchwrightError("lab.judge.profile", "the judge scorer needs lab.judgeProfile")
    if not (folder / "rubric.md").is_file():
        raise LaunchwrightError("lab.judge.rubric", f"the judge scorer needs {folder}/rubric.md")
    return await payer_of("the judge", manager, profile=settings.judge_profile, at=at)


async def plan_model(
    folder: Path,
    ids: list[str],
    *,
    scorer: str,
    flags: RunFlags,
    manager: LlmManager | None,
    settings: LabSettings,
    at: datetime,
) -> ModelPlan:
    variants = load_variants(folder, ids)
    task_file = folder / "task.py"
    task = (
        function_of(task_file, "run", f"lab_task_{folder.name}".replace("-", "_"))
        if task_file.is_file()
        else None
    )
    bare = [v.id for v in variants if task is None and v.profile is None]
    if bare:
        raise LaunchwrightError(
            "lab.variant.profile", f"variant {bare[0]} names no profile, and there is no task.py"
        )
    payers = {
        v.id: await payer_of(
            f"variant {v.id}",
            manager,
            profile=v.profile,
            model=v.model,
            shape=v.shape,
            price=v.price,
            at=at,
        )
        for v in variants
    }
    judge = await _judge(folder, scorer, manager, settings, at)
    every = [*payers.values(), *([judge] if judge else [])]
    return ModelPlan(
        variants,
        load_cases(folder),
        flags.concurrency,
        payers,
        judge,
        task,
        gate_failures(every, flags),
    )


def _usd(value: float | None) -> str:
    return "unknown" if value is None else f"{value:.4f}"


def dry_run_lines(plan: ModelPlan, folder: Path) -> list[str]:
    """One line per variant with its units, tokens and estimated USD, then the judge and the
    refusals. The output estimate is ``max_tokens`` of the variant, else ``DRY_RUN_OUT_TOKENS``."""
    levels = len(plan.levels)
    lines: list[str] = []
    for v in plan.variants:
        units = len(plan.cases) * levels
        tin = levels * sum(tokens_of((v.prompt or "") + as_text(c.input)) for c in plan.cases)
        tout = units * (v.params.max_tokens or DRY_RUN_OUT_TOKENS)
        usd = estimate_usd(plan.payers[v.id], tin, tout)
        unit = "unit" if units == 1 else "units"
        lines.append(
            f"variant {v.id}: {units} {unit}, {tin} tokens in, {tout} out, USD {_usd(usd)}"
        )
    if plan.judge is not None:
        rubric = (folder / "rubric.md").read_text(encoding="utf-8")
        calls = len(plan.cases) * levels * len(plan.variants)
        per_case = sum(
            tokens_of(rubric + as_text(c.input) + as_text(c.expected)) for c in plan.cases
        )
        tin = per_case * levels * len(plan.variants)
        usd = estimate_usd(plan.judge, tin, calls * DRY_RUN_OUT_TOKENS)
        lines.append(f"the judge: {calls} calls, {tin} tokens in, USD {_usd(usd)}")
    lines += [f"refused: {f}" for f in plan.failures]
    return lines
