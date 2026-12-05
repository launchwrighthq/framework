"""The scorers of a model run: ``exact`` compares with ``expected``, ``judge`` asks the judge
profile with ``rubric.md``, and ``script`` calls ``score(case, output)`` of ``score.py``."""

from __future__ import annotations

import json
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from launchwright.kernel import LaunchwrightError
from launchwright.llm import AnswerSchema, CallOptions, ChatRequest, LlmManager, UserMessage

from .cost import Payer
from .files import call, function_of
from .model_variants import Case, as_text

JUDGE_SCHEMA = AnswerSchema(
    {
        "type": "object",
        "properties": {
            "score": {"type": "number"},
            "passed": {"type": "boolean"},
            "why": {"type": "string"},
        },
        "required": ["score", "passed", "why"],
    },
    "lab_judge",
)


@dataclass(frozen=True)
class Score:
    """``usd`` is the cost of the scoring itself, such as the judge call."""

    score: float | None
    passed: bool | None
    why: str | None = None
    usd: float = 0.0


type Scorer = Callable[[Case, Any], Awaitable[Score]]


def _same(a: Any, b: Any) -> bool:
    if isinstance(a, str) and isinstance(b, str):
        return a.strip() == b.strip()
    return bool(a == b)


async def exact(case: Case, output: Any) -> Score:
    """1 when the output equals ``expected`` (strings compare without outer white space)."""
    if case.expected is None:
        return Score(None, None, "the case has no expected value")
    passed = _same(output, case.expected)
    return Score(1.0 if passed else 0.0, passed)


def _score_of(raw: Any, source: str) -> Score:
    if not isinstance(raw, dict):
        raise LaunchwrightError("lab.score.invalid", f"{source} gave {raw!r}, not an object")
    score, passed, why = raw.get("score"), raw.get("passed"), raw.get("why")
    if not (score is None or isinstance(score, int | float)) or isinstance(score, bool):
        raise LaunchwrightError("lab.score.invalid", f"{source} gave score {score!r}")
    if not (passed is None or isinstance(passed, bool)):
        raise LaunchwrightError("lab.score.invalid", f"{source} gave passed {passed!r}")
    return Score(None if score is None else float(score), passed, None if why is None else str(why))


def script_scorer(folder: Path) -> Scorer:
    fn = function_of(folder / "score.py", "score", f"lab_score_{folder.name}")

    async def run(case: Case, output: Any) -> Score:
        return _score_of(await call(fn, case.model_dump(), output), "score.py")

    return run


def judge_scorer(folder: Path, manager: LlmManager, judge: Payer) -> Scorer:
    """Asks the judge profile for ``{score, passed, why}`` with ``rubric.md`` as the system."""
    if judge.profile is None:
        raise LaunchwrightError("lab.judge.profile", "the judge scorer needs lab.judgeProfile")
    rubric = (folder / "rubric.md").read_text(encoding="utf-8")
    chain = f"{judge.profile.name}:[{judge.model}]" if judge.model else judge.profile.name

    async def run(case: Case, output: Any) -> Score:
        text = json.dumps(
            {"input": case.input, "expected": case.expected, "output": as_text(output)},
            ensure_ascii=False,
        )
        req = ChatRequest(messages=[UserMessage(text)], system=rubric, schema=JUDGE_SCHEMA)
        answer = await manager.chat("lab.judge", req, CallOptions(chain=chain))
        usd = judge.usd(answer.result.usage)
        if usd is None:
            raise LaunchwrightError("lab.cost.unknown", "the judge call gave no token count")
        verdict = _score_of(answer.json, "the judge")
        return Score(verdict.score, verdict.passed, verdict.why, usd)

    return run


def scorer_for(kind: str, folder: Path, manager: LlmManager | None, judge: Payer | None) -> Scorer:
    if kind == "exact":
        return exact
    if kind == "script":
        return script_scorer(folder)
    if manager is None or judge is None:
        raise LaunchwrightError("lab.judge.profile", "the judge scorer needs lab.judgeProfile")
    return judge_scorer(folder, manager, judge)
