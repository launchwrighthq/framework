from typing import Any

from launchwright.lab.services.metrics import level_metrics, model_result, regressions


def unit(case: str, level: int = 1, **extra: Any) -> dict[str, Any]:
    return {
        "variant": "a",
        "case": case,
        "concurrency": level,
        "latencyMs": 10,
        "usd": 0.01,
        **extra,
    }


def test_takes_nearest_rank_latency_and_counts_failures() -> None:
    rows = [unit(f"c{i}", latencyMs=ms, passed=True) for i, ms in enumerate([40, 10, 30, 20])]
    rows.append(unit("c9", error="HTTP 500", usd=None))
    got = level_metrics(rows)
    assert (got["latencyP50Ms"], got["latencyP95Ms"]) == (20, 40)
    assert got["failureRate"] == 1 / 5
    assert got["passRate"] == 1


def test_writes_each_metric_per_level_of_a_sweep() -> None:
    records = [unit("c1", 1, score=1), unit("c1", 8, score=0)]
    got = model_result(records, ["a"], [1, 8])
    assert (got["variants"]["a"]["score"], got["variants"]["a"]["score@8"]) == (1, 0)
    assert got["variants"]["a"]["totalUsd"] == 0.02
    assert got["totalUsd"] == 0.02


def test_names_each_case_that_passed_in_the_baseline_and_fails_now() -> None:
    baseline = [unit("c1", passed=True), unit("c2", passed=False)]
    now = [unit("c1", error="timeout"), unit("c2", passed=False)]
    assert regressions(now, baseline, 1) == [{"case": "c1", "variant": "a"}]
