"""The ``comfyui`` talking driver: uploads the portrait and the audio clip, runs a ComfyUI graph
and gives its first video file.

The bindings must bind ``image`` (a ``LoadImage`` input) and ``audio`` (a ``LoadAudio``
input). A ``prompt`` binding gives the capability ``prompt``.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any, ClassVar

import httpx
from launchwright.ai_media.drivers.image.contract import check_size
from launchwright.ai_media.drivers.video.comfyui import VIDEO_SUFFIXES
from launchwright.ai_media.drivers.video.contract import check_frames
from launchwright.ai_media.services.comfyui import ComfyClient, ComfyConfig, first_file
from launchwright.ai_media.services.errors import capability_missing
from launchwright.ai_media.services.inputs import MediaInput, read_media
from launchwright.kernel import BaseDriver
from pydantic import Field

from .contract import TALKING_SPEC_VERSION, TalkingParams


class ComfyTalkingConfig(ComfyConfig):
    """Config of the ``comfyui`` talking driver.

    ``speechUpload`` is the upload name of the audio clip, for a graph that reads a fixed file
    name. Without it the name is ``lw-speech.<suffix>``.
    """

    REQUIRED: ClassVar[tuple[str, ...]] = ("image", "audio")

    speech_upload: str | None = Field(default=None, min_length=1)


class ComfyUiTalkingDriver(BaseDriver):
    """Talking video with a ComfyUI graph. A capability follows the bindings of the graph."""

    def __init__(
        self, cfg: Mapping[str, Any] | None = None, *, client: httpx.Client | None = None
    ) -> None:
        config = ComfyTalkingConfig.model_validate(dict(cfg or {}))
        caps = [cap for cap in ("seed", "prompt") if cap in config.bindings]
        super().__init__("comfyui", TALKING_SPEC_VERSION, caps)
        self.comfy = ComfyClient(self.name, config, client=client)
        self._speech_upload = config.speech_upload

    def animate(
        self, portrait: MediaInput, audio: MediaInput, params: TalkingParams | None = None
    ) -> bytes:
        p = params or TalkingParams()
        check_size("talking", p.width, p.height)
        check_frames(1, p.fps)
        if p.prompt is not None and not self.supports("prompt"):
            raise capability_missing("talking", self.name, "prompt")
        face, _ = read_media("talking", portrait)
        speech, audio_name = read_media("talking", audio)
        values: dict[str, Any] = {
            "prompt": p.prompt,
            "seed": p.seed,
            "steps": p.steps,
            "model": p.model,
            **p.extra,
        }
        for name in ("width", "height", "fps"):
            if self.comfy.bound(name):
                values[name] = getattr(p, name)
        values["image"] = self.comfy.upload_image(face, "lw-portrait.png")
        speech_name = self._speech_upload or _audio_file(audio_name)
        values["audio"] = self.comfy.upload_image(speech, speech_name)
        return first_file(self.comfy.run(values), VIDEO_SUFFIXES, "talking", self.name)


#: The audio suffixes that keep their name on upload. Bytes with no file name go up as ``.wav``.
AUDIO_SUFFIXES = ("wav", "mp3", "flac", "ogg", "m4a", "opus")


def _audio_file(name: str) -> str:
    """The upload name of an audio clip. The suffix tells ``LoadAudio`` the format."""
    suffix = name.rsplit(".", 1)[-1].lower()
    return f"lw-speech.{suffix if suffix in AUDIO_SUFFIXES else 'wav'}"
