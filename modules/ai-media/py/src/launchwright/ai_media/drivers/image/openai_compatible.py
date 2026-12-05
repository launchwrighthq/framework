"""The ``openai-compatible`` image driver: ``POST <baseUrl>/images/generations``.

The size goes as ``<width>x<height>``. A hosted model has no seed and no step count, so the
driver sends neither.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

import httpx
from launchwright.ai_media.services.errors import capability_missing
from launchwright.ai_media.services.inputs import require_text
from launchwright.ai_media.services.openai_images import OpenAiImages
from launchwright.kernel import BaseDriver

from .contract import IMAGE_SPEC_VERSION, ImageParams, check_size


class OpenAiCompatibleImageDriver(BaseDriver):
    """Text to image over the OpenAI images API."""

    def __init__(
        self, cfg: Mapping[str, Any] | None = None, *, client: httpx.Client | None = None
    ) -> None:
        super().__init__("openai-compatible", IMAGE_SPEC_VERSION, [])
        self.images = OpenAiImages("image", self.name, cfg, client)
        self.model = self.images.model

    def generate(self, prompt: str, params: ImageParams | None = None) -> bytes:
        text = require_text("image", "prompt", prompt)
        p = params or ImageParams()
        check_size("image", p.width, p.height)
        if p.negative_prompt is not None:
            raise capability_missing("image", self.name, "negativePrompt")
        return self.images.generate(text, f"{p.width}x{p.height}", model=p.model, extra=p.extra)
