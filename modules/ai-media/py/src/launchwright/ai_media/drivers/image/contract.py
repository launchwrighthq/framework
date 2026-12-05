"""The ``image`` driver kind: an image from a text prompt."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Any, Protocol, runtime_checkable

from launchwright.kernel import Driver, LaunchwrightError

IMAGE_SPEC_VERSION = "1"

#: ``seed``: the same seed and params give the same image. ``negativePrompt``: the driver
#: uses ``negative_prompt``.
CAPABILITIES = frozenset({"seed", "negativePrompt"})

#: The largest width or height that a driver takes.
MAX_SIDE = 8192

PNG_MAGIC = b"\x89PNG\r\n\x1a\n"


@dataclass(frozen=True)
class ImageParams:
    """The params of one image. ``None`` keeps the value of the model or the graph."""

    width: int = 1024
    height: int = 1024
    steps: int | None = None
    seed: int | None = None
    guidance: float | None = None
    negative_prompt: str | None = None
    model: str | None = None
    extra: Mapping[str, Any] = field(default_factory=dict)


@runtime_checkable
class ImageDriver(Driver, Protocol):
    """Text to image. The result is a PNG file."""

    def generate(self, prompt: str, params: ImageParams | None = None) -> bytes:
        """Raise ``ai-media.input.empty`` for a blank prompt, ``ai-media.params.invalid``
        for a bad size."""
        ...


def check_size(kind: str, width: int, height: int) -> None:
    """Raise ``ai-media.params.invalid`` unless both sides are 8..MAX_SIDE and a multiple of 8."""
    for side, value in (("width", width), ("height", height)):
        if value < 8 or value > MAX_SIDE or value % 8:
            raise LaunchwrightError(
                "ai-media.params.invalid",
                f"{kind} {side} must be a multiple of 8 from 8 to {MAX_SIDE}, got {value}",
                context={"kind": kind, "param": side, "value": value},
            )
