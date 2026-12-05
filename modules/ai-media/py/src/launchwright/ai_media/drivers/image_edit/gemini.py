"""The ``gemini`` image_edit driver: a Gemini image model edits the source with the prompt."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

import httpx
from launchwright.ai_media.services.errors import capability_missing
from launchwright.ai_media.services.gemini_images import GeminiImages
from launchwright.ai_media.services.inputs import MediaInput, read_media, require_text
from launchwright.kernel import BaseDriver

from .contract import IMAGE_EDIT_SPEC_VERSION, ImageEditParams, check_strength


class GeminiImageEditDriver(BaseDriver):
    """Image edit over the Gemini API. It has no mask; an Imagen model cannot edit."""

    def __init__(
        self, cfg: Mapping[str, Any] | None = None, *, client: httpx.Client | None = None
    ) -> None:
        super().__init__("gemini", IMAGE_EDIT_SPEC_VERSION, [])
        self.images = GeminiImages("image_edit", self.name, cfg, client)
        self.model = self.images.model

    def edit(
        self, image: MediaInput, prompt: str, params: ImageEditParams | None = None
    ) -> bytes:
        text = require_text("image_edit", "prompt", prompt)
        source, _ = read_media("image_edit", image)
        p = params or ImageEditParams()
        check_strength(p.strength)
        if p.mask is not None:
            raise capability_missing("image_edit", self.name, "mask")
        if p.negative_prompt is not None:
            raise capability_missing("image_edit", self.name, "negativePrompt")
        return self.images.generate(text, None, model=p.model, source=source, extra=p.extra)
