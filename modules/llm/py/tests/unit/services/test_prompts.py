"""Prompt files: the loader, the render, the hash and the format check. The golden file holds the
render and the faults of the shared fixture folder; TS checks itself against the same file."""

import json
import shutil
from pathlib import Path
from typing import Any

import pytest
from launchwright.llm import Library, PromptError
from launchwright.llm.testing import prompt_file_tests

FIXTURES = Path(__file__).parents[4] / "fixtures"
LIB = Library(FIXTURES / "prompts")
GOLDEN: dict[str, Any] = json.loads((FIXTURES / "prompt-golden.json").read_text())


@pytest.fixture
def copied(tmp_path: Path) -> Library:
    shutil.copytree(FIXTURES / "prompts" / "demo", tmp_path / "demo")
    return Library(tmp_path)


@pytest.mark.parametrize(
    "golden", GOLDEN["renders"], ids=lambda g: f"{g['name']}-{json.dumps(g['variables'])}"
)
def test_renders_as_the_golden_file(golden: dict[str, Any]) -> None:
    r = LIB.load(golden["name"]).messages(**golden["variables"])
    assert list(r.messages) == golden["messages"]
    assert (r.hash, r.task, r.schema) == (golden["hash"], golden["task"], golden["schema"])


@pytest.mark.parametrize("relative", sorted(GOLDEN["faults"]))
def test_faults_match_the_golden_file(relative: str) -> None:
    assert LIB.check(relative) == GOLDEN["faults"][relative]


def test_a_value_is_never_read_as_template_syntax() -> None:
    text = LIB.load("demo/greet").render("system", name="{{ 7 * 7 }}{% if 1 %}", mood="flat")
    assert text == "You greet {{ 7 * 7 }}{% if 1 %}.\nBe plain."


def test_an_unknown_name_and_a_fragment_are_refused() -> None:
    for name in ("demo/nope", "demo/_tail"):
        with pytest.raises(PromptError, match="no prompt call"):
            LIB.load(name)


def test_a_missing_and_an_undeclared_variable_fail_the_render() -> None:
    with pytest.raises(PromptError, match="needs mood"):
        LIB.load("demo/greet").render("system", name="Ann")
    with pytest.raises(PromptError, match="not a declared variable"):
        LIB.load("demo/greet").render("system", name="Ann", mood="flat", tone="dry")
    with pytest.raises(PromptError, match="failed to render"):
        LIB.load("demo/greet").render("system", name="Ann", mood="absent")


def test_the_hash_moves_with_a_fragment_and_a_table_and_with_nothing_else(copied: Library) -> None:
    before = copied.load("demo/greet").hash
    (copied.root / "demo" / "other.yaml").write_text("unread: changed\n")
    assert copied.load("demo/greet").hash == before
    tail = copied.root / "demo" / "_tail.prompt"
    tail.write_text(tail.read_text().replace("Bye", "Farewell"))
    assert copied.load("demo/greet").hash != before


def test_an_override_replaces_the_file_and_joins_the_hash() -> None:
    tail = (FIXTURES / "prompts" / "demo" / "_tail.prompt").read_text().replace("Bye", "Ciao")
    over = LIB.with_overrides({"demo/_tail.prompt": tail}).load("demo/greet")
    assert over.hash != LIB.load("demo/greet").hash
    assert (
        over.messages(name="Ann", mood="flat", items=[]).messages[-1]["content"] == "\nCiao, Ann."
    )


test_demo_files, test_demo_calls = prompt_file_tests(
    FIXTURES / "prompts", lambda f: f.startswith("demo/")
)
