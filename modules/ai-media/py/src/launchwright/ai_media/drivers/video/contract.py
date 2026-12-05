"""The ``video`` driver kind: a video from a text prompt, and from a first image."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Any, Protocol, runtime_checkable

from launchwright.kernel import Driver, LaunchwrightError

VIDEO_SPEC_VERSION = "1"

#: ``seed``: the same seed and params give the same video. ``imageToVideo``: the driver
#: starts from ``VideoParams.image``.
CAPABILITIES = frozenset({"seed", "imageToVideo"})

#: The most frames that a driver takes in one call.
MAX_FRAMES = 1024


@dataclass(frozen=True)
class VideoParams:
    """The params of one video. ``image`` is the first frame (PNG or JPEG bytes)."""

    width: int = 832
    height: int = 480
    frames: int = 81
    fps: int = 16
    steps: int | None = None
    seed: int | None = None
    guidance: float | None = None
    negative_prompt: str | None = None
    model: str | None = None
    image: bytes | None = None
    extra: Mapping[str, Any] = field(default_factory=dict)


@runtime_checkable
class VideoDriver(Driver, Protocol):
    """Text (and image) to video. The result is an MP4 file."""

    def generate(self, prompt: str, params: VideoParams | None = None) -> bytes:
        """Raise ``ai-media.input.empty`` for a blank prompt, ``ai-media.params.invalid``
        for a bad size or frame count. A first image needs the capability ``imageToVideo``."""
        ...


def check_frames(frames: int, fps: int) -> None:
    """Raise ``ai-media.params.invalid`` unless ``1 <= frames <= MAX_FRAMES`` and ``fps >= 1``."""
    if not 1 <= frames <= MAX_FRAMES or fps < 1:
        raise LaunchwrightError(
            "ai-media.params.invalid",
            f"video needs 1 to {MAX_FRAMES} frames and fps >= 1, got {frames} at {fps}",
            context={"kind": "video", "frames": frames, "fps": fps},
        )


def is_mp4(data: bytes) -> bool:
    """True when the bytes start with an ISO media ``ftyp`` box."""
    return len(data) >= 12 and data[4:8] == b"ftyp"
