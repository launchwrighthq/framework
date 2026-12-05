"""The facts of one ai-media call that the ledger writes. This file needs no llm module."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class MediaCall:
    """The facts of one call before it runs. The task of its row is ``ai-media.<kind>.<role>``."""

    kind: str
    role: str
    driver: str
    model: str
    request_chars: int


@dataclass(frozen=True)
class MediaUse:
    """What one call used. ``chars`` is the billed text of a tts call; ``audio_ms`` the audio
    of an stt call."""

    images: int = 0
    response_chars: int = 0
    chars: int = 0
    audio_ms: int | None = None
