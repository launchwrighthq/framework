"""The ``fake`` image_edit driver: a one-colour PNG. The colour follows the source image, the
instruction and the params."""

from __future__ import annotations

import hashlib
from collections.abc import Mapping
from typing import Any

from launchwright.ai_media.drivers.image.fake import solid_png
from launchwright.ai_media.services.inputs import MediaInput, read_media, require_text
from launchwright.kernel import BaseDriver

from .contract import IMAGE_EDIT_SPEC_VERSION, ImageEditParams, check_strength

#: The width and height of each fake result.
SIDE = 64


class FakeImageEditDriver(BaseDriver):
    """Records each call in ``calls``."""

    def __init__(self, cfg: Mapping[str, Any] | None = None) -> None:
        super().__init__("fake", IMAGE_EDIT_SPEC_VERSION, ["seed", "mask"])
        self.calls: list[dict[str, Any]] = []

    def edit(
        self, image: MediaInput, prompt: str, params: ImageEditParams | None = None
    ) -> bytes:
        text = require_text("image_edit", "prompt", prompt)
        p = params or ImageEditParams()
        check_strength(p.strength)
        source, _ = read_media("image_edit", image)
        self.calls.append({"prompt": text, "params": p, "bytes": len(source)})
        note = f"{text}\0{p.seed}\0{p.strength}\0{p.mask is not None}".encode()
        digest = hashlib.sha256(source + b"\0" + note).digest()
        return solid_png(SIDE, SIDE, (digest[0], digest[1], digest[2]))
