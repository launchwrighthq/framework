"""The ``openai-compatible`` guard driver: ``POST <baseUrl>/moderations``.

An image goes as a ``data:`` URL in an ``image_url`` input, as ``omni-moderation`` takes it.
``thresholds`` blocks a category from a score, also when the service did not flag it.
"""

from __future__ import annotations

import base64
from collections.abc import Mapping
from typing import Any

import httpx
from launchwright.ai_media.services.config import DriverConfig
from launchwright.ai_media.services.errors import capability_missing, output_invalid
from launchwright.ai_media.services.http import HttpApi, bearer
from launchwright.ai_media.services.inputs import require_text
from launchwright.kernel import BaseDriver
from pydantic import Field

from .contract import GUARD_SPEC_VERSION, Verdict, require_image


class OpenAiGuardConfig(DriverConfig):
    """Config of the ``openai-compatible`` guard driver. ``baseUrl`` ends with ``/v1``."""

    base_url: str = Field(min_length=1)
    api_key: str | None = Field(default=None, min_length=1)
    model: str = Field(default="omni-moderation-latest", min_length=1)
    timeout: float = Field(default=60.0, gt=0)
    images: bool = True
    thresholds: dict[str, float] = Field(default_factory=dict)


def parse_moderation(body: Any, thresholds: Mapping[str, float]) -> Verdict | None:
    """The ``Verdict`` of the first result of a moderation body, or None for a bad body."""
    results = body.get("results") if isinstance(body, Mapping) else None
    if not isinstance(results, list) or not results or not isinstance(results[0], Mapping):
        return None
    first = results[0]
    flags = first.get("categories") or {}
    scores = {str(k): float(v) for k, v in (first.get("category_scores") or {}).items()}
    hits = [str(k) for k, v in flags.items() if v is True]
    hits += [k for k, limit in thresholds.items() if scores.get(k, 0.0) >= limit and k not in hits]
    blocked = bool(first.get("flagged")) or bool(hits)
    reason = f"flagged: {', '.join(hits)}" if hits else ("flagged" if blocked else None)
    return Verdict(allowed=not blocked, categories=tuple(hits), scores=scores, reason=reason)


class OpenAiCompatibleGuardDriver(BaseDriver):
    """Content checks over the OpenAI moderation API."""

    def __init__(
        self, cfg: Mapping[str, Any] | None = None, *, client: httpx.Client | None = None
    ) -> None:
        config = OpenAiGuardConfig.model_validate(dict(cfg or {}))
        caps = ["text", "image"] if config.images else ["text"]
        super().__init__("openai-compatible", GUARD_SPEC_VERSION, caps)
        self.model = config.model
        self.thresholds = dict(config.thresholds)
        self.api = HttpApi(
            self.name,
            config.base_url,
            headers=bearer(config.api_key),
            timeout=config.timeout,
            client=client,
        )

    def check(self, content: str | bytes, *, model: str | None = None) -> Verdict:
        payload: Any
        if isinstance(content, bytes):
            if not self.supports("image"):
                raise capability_missing("guard", self.name, "image")
            mime = require_image(content)
            url = f"data:{mime};base64,{base64.b64encode(content).decode('ascii')}"
            payload = [{"type": "image_url", "image_url": {"url": url}}]
        else:
            payload = require_text("guard", "text", content)
        body = self.api.json(
            "POST", "moderations", json={"model": model or self.model, "input": payload}
        )
        verdict = parse_moderation(body, self.thresholds)
        if verdict is None:
            raise output_invalid("guard", self.name, "the body has no 'results'")
        return verdict
