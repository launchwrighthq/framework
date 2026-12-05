"""The ``comfyui`` image_edit driver: uploads the source image, runs a ComfyUI graph and gives
its first image.

The bindings must bind ``prompt`` and ``image``. A ``mask`` binding gives the capability
``mask``: the mask goes up as a second input file.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any, ClassVar

import httpx
from launchwright.ai_media.drivers.image.comfyui import IMAGE_SUFFIXES
from launchwright.ai_media.services.comfyui import ComfyClient, ComfyConfig, first_file
from launchwright.ai_media.services.errors import capability_missing
from launchwright.ai_media.services.inputs import MediaInput, read_media, require_text
from launchwright.kernel import BaseDriver

from .contract import IMAGE_EDIT_SPEC_VERSION, ImageEditParams, check_strength


class ComfyEditConfig(ComfyConfig):
    """Config of the ``comfyui`` image_edit driver."""

    REQUIRED: ClassVar[tuple[str, ...]] = ("prompt", "image")


class ComfyUiImageEditDriver(BaseDriver):
    """Image edit with a ComfyUI graph. A capability follows the bindings of the graph."""

    def __init__(
        self, cfg: Mapping[str, Any] | None = None, *, client: httpx.Client | None = None
    ) -> None:
        config = ComfyEditConfig.model_validate(dict(cfg or {}))
        caps = [cap for cap in ("seed", "mask") if cap in config.bindings]
        super().__init__("comfyui", IMAGE_EDIT_SPEC_VERSION, caps)
        self.comfy = ComfyClient(self.name, config, client=client)

    def edit(
        self, image: MediaInput, prompt: str, params: ImageEditParams | None = None
    ) -> bytes:
        text = require_text("image_edit", "prompt", prompt)
        p = params or ImageEditParams()
        check_strength(p.strength)
        if p.mask is not None and not self.supports("mask"):
            raise capability_missing("image_edit", self.name, "mask")
        source, _ = read_media("image_edit", image)
        values: dict[str, Any] = {
            "prompt": text,
            "negative_prompt": p.negative_prompt,
            "seed": p.seed,
            "steps": p.steps,
            "guidance": p.guidance,
            "strength": p.strength,
            "model": p.model,
            **p.extra,
        }
        values["image"] = self.comfy.upload_image(source, "lw-edit-source.png")
        if p.mask is not None:
            values["mask"] = self.comfy.upload_image(p.mask, "lw-edit-mask.png")
        return first_file(self.comfy.run(values), IMAGE_SUFFIXES, "image_edit", self.name)
