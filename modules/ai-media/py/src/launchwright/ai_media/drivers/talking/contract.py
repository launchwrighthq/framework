"""The ``talking`` driver kind: a video of a portrait that speaks an audio clip."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Any, Protocol, runtime_checkable

from launchwright.ai_media.services.inputs import MediaInput
from launchwright.kernel import Driver

TALKING_SPEC_VERSION = "1"

#: ``seed``: the same seed, inputs and params give the same video. ``prompt``: the driver uses
#: ``TalkingParams.prompt`` to guide the motion.
CAPABILITIES = frozenset({"seed", "prompt"})


@dataclass(frozen=True)
class TalkingParams:
    """The params of one video. The length follows the audio clip.

    ``None`` keeps the value of the model or the graph.
    """

    width: int = 832
    height: int = 480
    fps: int = 25
    steps: int | None = None
    seed: int | None = None
    prompt: str | None = None
    model: str | None = None
    extra: Mapping[str, Any] = field(default_factory=dict)


@runtime_checkable
class TalkingDriver(Driver, Protocol):
    """Portrait and speech to video. The result is an MP4 file."""

    def animate(
        self, portrait: MediaInput, audio: MediaInput, params: TalkingParams | None = None
    ) -> bytes:
        """Raise ``ai-media.input.empty`` or ``ai-media.input.not_found`` for a bad input,
        ``ai-media.params.invalid`` for a bad size or fps, and ``ai-media.capability.missing``
        for a prompt without the capability ``prompt``."""
        ...
