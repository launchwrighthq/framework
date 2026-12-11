"""The ``max_tokens`` of a call that sets none: ``llm.maxTokensDefault``, with one warning per task
when the fallback meets a model that thinks on every call. TS twin: ``services/max-tokens.mts``."""

from __future__ import annotations

import logging

from .attempt_types import Attempt
from .model_data import refuses_disabled_thinking


class MaxTokensDefault:
    def __init__(self, value: int, log: logging.Logger) -> None:
        self.value = value
        self._log = log
        # The tasks that this process warned about: a log dedupe only.
        self._warned: set[str] = set()

    def of(self, task: str, requested: int | None, a: Attempt) -> int | None:
        """The ``max_tokens`` of a call: the request value, else None when the profile sets
        ``max_tokens`` (the driver sends the profile value), else ``llm.maxTokensDefault``.
        Thinking tokens count toward the limit, so the fallback on an always-thinking model logs
        one warning per task."""
        if requested is not None or a.profile.max_tokens is not None:
            return requested
        if refuses_disabled_thinking(a.profile, a.model) and task not in self._warned:
            self._warned.add(task)
            self._log.warning(
                "llm call has no maxTokens and its model thinks on every call;"
                " set maxTokens on the request or the profile",
                extra={
                    "task": task,
                    "profile": a.profile.name,
                    "model": a.model,
                    "max_tokens": self.value,
                },
            )
        return self.value
