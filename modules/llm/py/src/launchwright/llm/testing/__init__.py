"""Test helpers of launchwright-llm: the chat contract suite, the fixture replay and the prompt
format test."""

from __future__ import annotations

from collections.abc import Callable
from pathlib import Path

from ..services.prompts import HASH_CHARS, Library
from .contract import (
    CHAT_CONTRACT,
    CONTRACT_KEY,
    CONTRACT_MODEL,
    STATUS_CASES,
    TINY_PNG,
)
from .replay import Replay, ReplayedRequest, load_exchanges, recorded_profile, replay


def prompt_file_tests(
    directory: str | Path, only: Callable[[str], bool] = lambda f: True
) -> tuple[Callable[[str], None], Callable[[str], None]]:
    """The format test of a prompt folder, as two pytest functions: one per file, one per call.

    In a test module: ``test_files, test_calls = prompt_file_tests("apps/ai/prompts")``.
    """
    import pytest

    lib = Library(Path(directory))
    files = [f for f in lib.files() if only(f)]
    names = [n for n in lib.names() if only(n + ".prompt")]
    if not files:
        raise AssertionError(f"{directory} holds no prompt files")

    @pytest.mark.parametrize("relative", files)
    def test_file(relative: str) -> None:
        assert lib.check(relative) == []

    @pytest.mark.parametrize("name", names)
    def test_call(name: str) -> None:
        assert len(lib.load(name).hash) == HASH_CHARS

    return test_file, test_call


__all__ = [
    "CHAT_CONTRACT",
    "CONTRACT_KEY",
    "CONTRACT_MODEL",
    "STATUS_CASES",
    "TINY_PNG",
    "Replay",
    "ReplayedRequest",
    "load_exchanges",
    "prompt_file_tests",
    "recorded_profile",
    "replay",
]
