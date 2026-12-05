from pathlib import Path

import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.lab.services.model_variants import Case
from launchwright.lab.services.scorers import exact, script_scorer


async def test_exact_compares_text_without_outer_white_space() -> None:
    got = await exact(Case(id="c1", input="q", expected="yes"), " yes\n")
    assert (got.score, got.passed) == (1.0, True)


async def test_exact_gives_no_score_to_a_case_without_expected() -> None:
    got = await exact(Case(id="c1", input="q"), "yes")
    assert (got.score, got.passed) == (None, None)


async def test_script_scorer_reads_the_score_of_score_py(tmp_path: Path) -> None:
    (tmp_path / "score.py").write_text(
        "def score(case, output):\n"
        "    passed = output == case['expected']\n"
        "    return {'score': len(output) / 10, 'passed': passed, 'why': 'len'}\n"
    )
    got = await script_scorer(tmp_path)(Case(id="c1", input="q", expected="abcde"), "abcde")
    assert (got.score, got.passed, got.why) == (0.5, True, "len")


async def test_script_scorer_refuses_a_score_that_is_not_a_number(tmp_path: Path) -> None:
    (tmp_path / "score.py").write_text("def score(case, output):\n    return {'score': 'high'}\n")
    with pytest.raises(LaunchwrightError) as info:
        await script_scorer(tmp_path)(Case(id="c1", input="q"), "x")
    assert info.value.message == "score.py gave score 'high'"
