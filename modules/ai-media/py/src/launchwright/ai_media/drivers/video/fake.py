"""The ``fake`` video driver: an ``ftyp`` box and a JSON note of the call. It plays nowhere."""

from __future__ import annotations

import json
from collections.abc import Mapping
from typing import Any

from launchwright.ai_media.drivers.image.contract import check_size
from launchwright.ai_media.services.inputs import require_text
from launchwright.kernel import BaseDriver

from .contract import VIDEO_SPEC_VERSION, VideoParams, check_frames

FTYP = b"\x00\x00\x00\x18ftypisom\x00\x00\x02\x00isomiso2"


class FakeVideoDriver(BaseDriver):
    """Records each call in ``calls``. The same prompt and params give the same bytes."""

    def __init__(self, cfg: Mapping[str, Any] | None = None) -> None:
        super().__init__("fake", VIDEO_SPEC_VERSION, ["seed", "imageToVideo"])
        self.calls: list[dict[str, Any]] = []

    def generate(self, prompt: str, params: VideoParams | None = None) -> bytes:
        text = require_text("video", "prompt", prompt)
        p = params or VideoParams()
        check_size("video", p.width, p.height)
        check_frames(p.frames, p.fps)
        self.calls.append({"prompt": text, "params": p})
        note = {
            "prompt": text,
            "size": [p.width, p.height],
            "frames": p.frames,
            "fps": p.fps,
            "seed": p.seed,
            "image": p.image is not None,
        }
        return FTYP + json.dumps(note, sort_keys=True).encode()
