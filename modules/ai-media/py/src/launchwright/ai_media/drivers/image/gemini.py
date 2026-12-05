"""The ``gemini`` image driver: an Imagen or a Gemini image model of the Gemini API.

The size goes as an aspect ratio. The model picks the pixel size.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

import httpx
from launchwright.ai_media.services.errors import capability_missing
from launchwright.ai_media.services.gemini_images import GeminiImages, aspect_ratio
from launchwright.ai_media.services.inputs import require_text
from launchwright.kernel import BaseDriver

from .contract import IMAGE_SPEC_VERSION, ImageParams, check_size


class GeminiImageDriver(BaseDriver):
    """Text to image over the Gemini API."""

    def __init__(
        self, cfg: Mapping[str, Any] | None = None, *, client: httpx.Client | None = None
    ) -> None:
        super().__init__("gemini", IMAGE_SPEC_VERSION, [])
        self.images = GeminiImages("image", self.name, cfg, client)
        self.model = self.images.model

    def generate(self, prompt: str, params: ImageParams | None = None) -> bytes:
        text = require_text("image", "prompt", prompt)
        p = params or ImageParams()
        check_size("image", p.width, p.height)
        if p.negative_prompt is not None:
            raise capability_missing("image", self.name, "negativePrompt")
        return self.images.generate(
            text, aspect_ratio(p.width, p.height), model=p.model, source=None, extra=p.extra
        )
