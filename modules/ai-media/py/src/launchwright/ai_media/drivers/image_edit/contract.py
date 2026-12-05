"""The ``image_edit`` driver kind: a new image from a source image and a text instruction."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Any, Protocol, runtime_checkable

from launchwright.ai_media.services.inputs import MediaInput
from launchwright.kernel import Driver, LaunchwrightError

IMAGE_EDIT_SPEC_VERSION = "1"

#: ``seed``: the same seed, source and params give the same image. ``mask``: the driver changes
#: only the white area of ``ImageEditParams.mask``.
CAPABILITIES = frozenset({"seed", "mask"})


@dataclass(frozen=True)
class ImageEditParams:
    """The params of one edit. ``None`` keeps the value of the model or the graph.

    ``strength`` is from 0 (keep the source) to 1 (ignore the source). ``mask`` is a PNG of
    the source size.
    """

    steps: int | None = None
    seed: int | None = None
    guidance: float | None = None
    strength: float | None = None
    negative_prompt: str | None = None
    model: str | None = None
    mask: bytes | None = None
    extra: Mapping[str, Any] = field(default_factory=dict)


@runtime_checkable
class ImageEditDriver(Driver, Protocol):
    """Image and instruction to image. The result is a PNG file."""

    def edit(
        self, image: MediaInput, prompt: str, params: ImageEditParams | None = None
    ) -> bytes:
        """Raise ``ai-media.input.empty`` for a blank prompt or an empty image,
        ``ai-media.params.invalid`` for a strength outside 0 to 1, and
        ``ai-media.capability.missing`` for a mask without the capability ``mask``."""
        ...


def check_strength(strength: float | None) -> None:
    """Raise ``ai-media.params.invalid`` for a strength outside 0 to 1."""
    if strength is not None and not 0.0 <= strength <= 1.0:
        raise LaunchwrightError(
            "ai-media.params.invalid",
            f"image_edit strength must be from 0 to 1, got {strength}",
            context={"kind": "image_edit", "param": "strength", "value": strength},
        )
