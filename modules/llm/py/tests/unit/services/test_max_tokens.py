"""The max_tokens of a call that sets none, and its warning on a model that thinks on every call."""

import logging

import pytest
from launchwright.llm.services.attempt_types import Attempt
from launchwright.llm.services.max_tokens import MaxTokensDefault
from launchwright.llm.services.profiles import Profile
from launchwright.llm.services.routing import RouteLink

LOG = logging.getLogger("test.max_tokens")


def _attempt(model: str, max_tokens: int | None = None) -> Attempt:
    profile = Profile(name="p", driver="anthropic", max_tokens=max_tokens)
    return Attempt(profile, RouteLink("p"), model, None, 0, 1)


def test_gives_the_default_when_neither_the_request_nor_the_profile_sets_max_tokens() -> None:
    assert MaxTokensDefault(9000, LOG).of("summarize", None, _attempt("claude-opus-4-8")) == 9000


def test_keeps_the_request_value_and_leaves_a_profile_ceiling_to_the_driver() -> None:
    d = MaxTokensDefault(9000, LOG)
    assert d.of("summarize", 500, _attempt("claude-opus-4-8")) == 500
    assert d.of("summarize", None, _attempt("claude-opus-4-8", max_tokens=2000)) is None


def test_warns_once_per_task_when_the_default_meets_a_model_that_always_thinks(
    caplog: pytest.LogCaptureFixture,
) -> None:
    d = MaxTokensDefault(4096, LOG)
    with caplog.at_level(logging.WARNING, logger=LOG.name):
        d.of("summarize", None, _attempt("claude-opus-5-5"))
        d.of("summarize", None, _attempt("claude-opus-5-5"))
        d.of("translate", None, _attempt("claude-opus-5-5"))
        d.of("classify", None, _attempt("claude-opus-4-8"))
    fields = [(r.task, r.profile, r.model, r.max_tokens) for r in caplog.records]  # type: ignore[attr-defined]
    assert fields == [
        ("summarize", "p", "claude-opus-5-5", 4096),
        ("translate", "p", "claude-opus-5-5", 4096),
    ]
