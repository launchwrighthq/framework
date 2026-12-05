"""The ``openai-compatible`` image_edit driver: ``POST <baseUrl>/images/edits``.

The source and the mask go as PNG files. A hosted model has no seed, step count or strength,
so the driver sends none of them.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

import httpx
from launchwright.ai_media.services.errors import capability_missing
from launchwright.ai_media.services.inputs import MediaInput, read_media, require_text
from launchwright.ai_media.services.openai_images import OpenAiImages
from launchwright.kernel import BaseDriver

from .contract import IMAGE_EDIT_SPEC_VERSION, ImageEditParams, check_strength


class OpenAiCompatibleImageEditDriver(BaseDriver):
    """Image edit over the OpenAI images API. A mask limits the edit to its clear area."""

    def __init__(
        self, cfg: Mapping[str, Any] | None = None, *, client: httpx.Client | None = None
    ) -> None:
        super().__init__("openai-compatible", IMAGE_EDIT_SPEC_VERSION, ["mask"])
        self.images = OpenAiImages("image_edit", self.name, cfg, client)
        self.model = self.images.model

    def edit(
        self, image: MediaInput, prompt: str, params: ImageEditParams | None = None
    ) -> bytes:
        text = require_text("image_edit", "prompt", prompt)
        source = read_media("image_edit", image)
        p = params or ImageEditParams()
        check_strength(p.strength)
        if p.negative_prompt is not None:
            raise capability_missing("image_edit", self.name, "negativePrompt")
        return self.images.edit(source, text, model=p.model, mask=p.mask, extra=p.extra)
