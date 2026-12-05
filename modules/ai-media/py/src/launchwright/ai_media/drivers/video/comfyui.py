"""The ``comfyui`` video driver: runs a ComfyUI graph and gives its first video file.

A first image goes up through ``/upload/image`` and the ``image`` binding gets its name.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

import httpx
from launchwright.ai_media.drivers.image.contract import check_size
from launchwright.ai_media.services.comfyui import ComfyClient, ComfyConfig, first_file
from launchwright.ai_media.services.errors import capability_missing
from launchwright.ai_media.services.inputs import require_text
from launchwright.kernel import BaseDriver

from .contract import VIDEO_SPEC_VERSION, VideoParams, check_frames

VIDEO_SUFFIXES = (".mp4", ".mov", ".m4v")


class ComfyUiVideoDriver(BaseDriver):
    """Text and image to video with a ComfyUI graph. The bindings give the capabilities."""

    def __init__(
        self, cfg: Mapping[str, Any] | None = None, *, client: httpx.Client | None = None
    ) -> None:
        config = ComfyConfig.model_validate(dict(cfg or {}))
        caps = [
            cap
            for cap, param in (("seed", "seed"), ("imageToVideo", "image"))
            if param in config.bindings
        ]
        super().__init__("comfyui", VIDEO_SPEC_VERSION, caps)
        self.comfy = ComfyClient(self.name, config, client=client)

    def generate(self, prompt: str, params: VideoParams | None = None) -> bytes:
        text = require_text("video", "prompt", prompt)
        p = params or VideoParams()
        check_size("video", p.width, p.height)
        check_frames(p.frames, p.fps)
        values: dict[str, Any] = {
            "prompt": text,
            "negative_prompt": p.negative_prompt,
            "seed": p.seed,
            "steps": p.steps,
            "guidance": p.guidance,
            "model": p.model,
            **p.extra,
        }
        for name in ("width", "height", "frames", "fps"):
            if self.comfy.bound(name):
                values[name] = getattr(p, name)
        if p.image is not None:
            if not self.supports("imageToVideo"):
                raise capability_missing("video", self.name, "imageToVideo")
            values["image"] = self.comfy.upload_image(p.image, "lw-first-frame.png")
        return first_file(self.comfy.run(values), VIDEO_SUFFIXES, "video", self.name)
