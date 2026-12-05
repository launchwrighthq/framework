"""The ``result`` of ``run.json`` from the ledger lines of a model run, and the baseline check.

Each metric of a variant is over its first concurrency level. With a sweep of two or more levels,
each metric is written once more per level as ``<metric>@<level>``. ``totalUsd`` of a variant
sums every level. A metric with no value is None, such as ``passRate`` with no ``expected``."""

from __future__ import annotations

import math
from collections.abc import Iterable
from typing import Any

type Record = dict[str, Any]
type Metrics = dict[str, float | None]


def _mean(values: list[float]) -> float | None:
    return sum(values) / len(values) if values else None


def _rank(sorted_values: list[float], p: float) -> float | None:
    """The nearest-rank percentile ``p`` (0 to 1) of sorted values."""
    if not sorted_values:
        return None
    return sorted_values[max(0, math.ceil(p * len(sorted_values)) - 1)]


def _sum(values: Iterable[Any]) -> float | None:
    known = [float(v) for v in values if v is not None]
    return sum(known) if known else None


def spent(record: Record) -> float:
    """The known USD of one ledger line: the call and its scoring."""
    return float(record.get("usd") or 0) + float(record.get("scoreUsd") or 0)


def level_metrics(rows: list[Record]) -> Metrics:
    ok = [r for r in rows if "error" not in r]
    scores = [float(r["score"]) for r in ok if r.get("score") is not None]
    judged = [bool(r["passed"]) for r in ok if r.get("passed") is not None]
    latency = sorted(float(r["latencyMs"]) for r in ok)
    return {
        "cases": float(len(rows)),
        "score": _mean(scores),
        "passRate": _mean([1.0 if p else 0.0 for p in judged]),
        "failureRate": (len(rows) - len(ok)) / len(rows) if rows else None,
        "latencyP50Ms": _rank(latency, 0.5),
        "latencyP95Ms": _rank(latency, 0.95),
        "tokensIn": _sum(r.get("tokensIn") for r in ok),
        "tokensOut": _sum(r.get("tokensOut") for r in ok),
        "usdPerCall": _mean([float(r["usd"]) for r in ok if r.get("usd") is not None]),
        "totalUsd": sum(spent(r) for r in rows),
    }


def model_result(records: list[Record], variants: list[str], levels: list[int]) -> dict[str, Any]:
    """``result`` of ``run.json`` for the variants and levels of this run."""
    out: dict[str, Metrics] = {}
    for vid in variants:
        mine = [r for r in records if r.get("variant") == vid and r.get("concurrency") in levels]
        if not mine:
            continue
        by_level = {c: [r for r in mine if r["concurrency"] == c] for c in levels}
        metrics = level_metrics(by_level[levels[0]])
        metrics["totalUsd"] = sum(spent(r) for r in mine)
        if len(levels) > 1:
            for c in levels:
                metrics.update({f"{k}@{c}": v for k, v in level_metrics(by_level[c]).items()})
        out[vid] = metrics
    return {"variants": out, "totalUsd": sum(spent(r) for r in records)}


def regressions(records: list[Record], baseline: list[Record], level: int) -> list[dict[str, str]]:
    """Each case and variant that passed in the baseline and does not pass now."""
    base_level = min((r["concurrency"] for r in baseline if "concurrency" in r), default=1)
    passed = {
        (r["variant"], r["case"])
        for r in baseline
        if r.get("concurrency") == base_level and r.get("passed") is True
    }
    return [
        {"case": r["case"], "variant": r["variant"]}
        for r in records
        if r.get("concurrency") == level
        and (r["variant"], r["case"]) in passed
        and r.get("passed") is not True
    ]
