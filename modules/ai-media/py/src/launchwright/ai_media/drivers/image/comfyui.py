"""The ``comfyui`` image driver: runs a ComfyUI graph and gives its first image."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

import httpx
from launchwright.ai_media.services.comfyui import ComfyClient, ComfyConfig, first_file
from launchwright.ai_media.services.inputs import require_text
from launchwright.kernel import BaseDriver

from .contract import IMAGE_SPEC_VERSION, ImageParams, check_size

IMAGE_SUFFIXES = (".png", ".jpg", ".jpeg", ".webp")


class ComfyUiImageDriver(BaseDriver):
    """Text to image with a ComfyUI graph. A capability follows the bindings of the graph."""

    def __init__(
        self, cfg: Mapping[str, Any] | None = None, *, client: httpx.Client | None = None
    ) -> None:
        config = ComfyConfig.model_validate(dict(cfg or {}))
        caps = [
            cap
            for cap, param in (("seed", "seed"), ("negativePrompt", "negative_prompt"))
            if param in config.bindings
        ]
        super().__init__("comfyui", IMAGE_SPEC_VERSION, caps)
        self.comfy = ComfyClient(self.name, config, client=client)

    def generate(self, prompt: str, params: ImageParams | None = None) -> bytes:
        text = require_text("image", "prompt", prompt)
        p = params or ImageParams()
        check_size("image", p.width, p.height)
        values: dict[str, Any] = {
            "prompt": text,
            "negative_prompt": p.negative_prompt,
            "seed": p.seed,
            "steps": p.steps,
            "guidance": p.guidance,
            "model": p.model,
            **p.extra,
        }
        for side in ("width", "height"):
            if self.comfy.bound(side):
                values[side] = getattr(p, side)
        return first_file(self.comfy.run(values), IMAGE_SUFFIXES, "image", self.name)
