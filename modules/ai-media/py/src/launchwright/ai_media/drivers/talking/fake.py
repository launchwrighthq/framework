"""The ``fake`` talking driver: an ``ftyp`` box and a JSON note of the call. It plays nowhere."""

from __future__ import annotations

import hashlib
import json
from collections.abc import Mapping
from typing import Any

from launchwright.ai_media.drivers.image.contract import check_size
from launchwright.ai_media.drivers.video.contract import check_frames
from launchwright.ai_media.drivers.video.fake import FTYP
from launchwright.ai_media.services.inputs import MediaInput, read_media
from launchwright.kernel import BaseDriver

from .contract import TALKING_SPEC_VERSION, TalkingParams


class FakeTalkingDriver(BaseDriver):
    """Records each call in ``calls``. The same inputs and params give the same bytes."""

    def __init__(self, cfg: Mapping[str, Any] | None = None) -> None:
        super().__init__("fake", TALKING_SPEC_VERSION, ["seed", "prompt"])
        self.calls: list[dict[str, Any]] = []

    def animate(
        self, portrait: MediaInput, audio: MediaInput, params: TalkingParams | None = None
    ) -> bytes:
        p = params or TalkingParams()
        check_size("talking", p.width, p.height)
        check_frames(1, p.fps)
        face, _ = read_media("talking", portrait)
        speech, _ = read_media("talking", audio)
        self.calls.append({"params": p, "portrait": len(face), "audio": len(speech)})
        note = {
            "portrait": hashlib.sha256(face).hexdigest()[:16],
            "audio": hashlib.sha256(speech).hexdigest()[:16],
            "size": [p.width, p.height],
            "fps": p.fps,
            "seed": p.seed,
            "prompt": p.prompt,
        }
        return FTYP + json.dumps(note, sort_keys=True).encode()
