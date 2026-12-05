"""The units of a model run: each variant, at each concurrency level, on each case. A finished
unit goes to the ledger at once, so a killed run resumes at the next case."""

from __future__ import annotations

import asyncio
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from launchwright.kernel import Clock, LaunchwrightError
from launchwright.llm import CallOptions, LlmError, LlmManager, Usage

from .cost import Payer
from .files import call
from .ledger import RunFolder, iso
from .metrics import Record, spent
from .model_variants import Case, ModelVariant, chat_request
from .scorers import Scorer


@dataclass(frozen=True)
class TaskOutput:
    """What ``run(variant, case)`` of ``task.py`` may give instead of a bare output, so that the
    run can price the call. ``usd`` wins over the tokens."""

    output: Any
    tokens_in: int | None = None
    tokens_out: int | None = None
    usd: float | None = None


@dataclass
class ModelRun:
    folder: Path
    run: RunFolder
    variants: list[ModelVariant]
    payers: dict[str, Payer]
    cases: list[Case]
    levels: tuple[int, ...]
    scorer: Scorer
    manager: LlmManager | None
    task: Callable[..., Any] | None
    clock: Clock
    max_usd: float | None
    out: Callable[[str], None]
    spent: float = 0.0
    stop: str | None = field(default=None)


def unit_id(variant: str, level: int, case: str) -> str:
    return f"{variant}@{level}/{case}"


async def _answer(
    m: ModelRun, variant: ModelVariant, case: Case
) -> tuple[Any, float | None, Usage]:
    payer = m.payers[variant.id]
    if m.task is not None:
        got = await call(m.task, variant.model_dump(), case.model_dump())
        if isinstance(got, TaskOutput):
            usage = Usage(got.tokens_in, got.tokens_out)
            return got.output, got.usd if got.usd is not None else payer.usd(usage), usage
        return got, payer.usd(Usage()), Usage()
    if m.manager is None or variant.chain is None:
        raise LaunchwrightError("lab.variant.profile", f"variant {variant.id} names no profile")
    answer = await m.manager.chat(
        "lab", chat_request(variant, case), CallOptions(chain=variant.chain)
    )
    usage = answer.result.usage
    return answer.text, payer.usd(usage), usage


async def _unit(m: ModelRun, variant: ModelVariant, level: int, case: Case) -> Record:
    record: Record = {
        "unit": unit_id(variant.id, level, case.id),
        "variant": variant.id,
        "concurrency": level,
        "case": case.id,
        "input": case.input,
        "at": iso(m.clock.now()),
    }
    if case.expected is not None:
        record["expected"] = case.expected
    start = m.clock.timestamp()
    try:
        output, usd, usage = await _answer(m, variant, case)
    except LlmError as error:
        latency = round((m.clock.timestamp() - start) * 1000)
        return {**record, "error": str(error), "latencyMs": latency, "usd": None}
    latency = round((m.clock.timestamp() - start) * 1000)
    if usd is None:
        raise LaunchwrightError(
            "lab.cost.unknown",
            f"variant {variant.id} case {case.id}: the call gave no token count or usd,"
            " so its cost is unknown (task.py of a paid variant returns TaskOutput)",
        )
    score = await m.scorer(case, output)
    return {
        **record,
        "output": output,
        "score": score.score,
        "passed": score.passed,
        "why": score.why,
        "latencyMs": latency,
        "tokensIn": usage.input_tokens,
        "tokensOut": usage.output_tokens,
        "usd": usd,
        "scoreUsd": score.usd,
    }


def _should_stop(m: ModelRun) -> bool:
    if m.stop is None and m.run.stop_requested():
        m.stop = "marker"
    if m.stop is None and m.max_usd is not None and m.spent >= m.max_usd:
        m.stop = "cap"
    return m.stop is not None


async def _level(m: ModelRun, variant: ModelVariant, level: int, todo: list[Case]) -> None:
    gate = asyncio.Semaphore(level)

    async def one(case: Case) -> None:
        async with gate:
            if _should_stop(m):
                return
            record = await _unit(m, variant, level, case)
            m.run.append(record)
            m.spent += spent(record)
            state = "failed" if "error" in record else f"passed={record['passed']}"
            m.out(f"{variant.id} @{level} {case.id}: {state}")

    await asyncio.gather(*(one(c) for c in todo))


async def run_units(m: ModelRun) -> str | None:
    """Runs every unit that the ledger lacks. Gives why it stopped (marker or cap), else None."""
    records = m.run.records()
    done = {r["unit"] for r in records}
    m.spent = sum(spent(r) for r in records)
    for variant in m.variants:
        for level in m.levels:
            todo = [c for c in m.cases if unit_id(variant.id, level, c.id) not in done]
            await _level(m, variant, level, todo)
            if m.stop is not None:
                return m.stop
    return None
