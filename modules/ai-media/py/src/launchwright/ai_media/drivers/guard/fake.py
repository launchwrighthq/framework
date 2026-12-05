"""The ``fake`` guard driver: blocks a text that holds a blocked word, and allows each image."""

from __future__ import annotations

import re
from collections.abc import Mapping
from typing import Any

from launchwright.ai_media.services.errors import input_empty
from launchwright.ai_media.services.inputs import require_text
from launchwright.kernel import BaseDriver

from .contract import GUARD_SPEC_VERSION, Verdict

#: Blocked words by category. A config ``blocked = { category = [words] }`` replaces them.
BLOCKED: dict[str, tuple[str, ...]] = {"violence": ("hurt", "kill")}


class FakeGuardDriver(BaseDriver):
    """Records each call in ``calls``."""

    def __init__(self, cfg: Mapping[str, Any] | None = None) -> None:
        super().__init__("fake", GUARD_SPEC_VERSION, ["text", "image"])
        raw = (cfg or {}).get("blocked", BLOCKED)
        self.blocked = {category: tuple(words) for category, words in raw.items()}
        self.calls: list[str | bytes] = []

    def check(self, content: str | bytes, *, model: str | None = None) -> Verdict:
        if isinstance(content, bytes):
            if not content:
                raise input_empty("guard", "image")
            self.calls.append(content)
            return Verdict(allowed=True, scores={c: 0.0 for c in self.blocked})
        text = require_text("guard", "text", content).lower()
        self.calls.append(text)
        tokens = set(re.findall(r"[a-z']+", text))
        hits = tuple(c for c, words in self.blocked.items() if tokens & set(words))
        scores = {c: (1.0 if c in hits else 0.0) for c in self.blocked}
        reason = f"blocked words of {', '.join(hits)}" if hits else None
        return Verdict(allowed=not hits, categories=hits, scores=scores, reason=reason)
