"""The ``guard`` driver kind: a content check of a text or an image."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Protocol, runtime_checkable

from launchwright.ai_media.services.errors import input_empty
from launchwright.kernel import Driver, LaunchwrightError

GUARD_SPEC_VERSION = "1"

#: ``text``: ``check`` takes a str. ``image``: ``check`` takes image bytes (PNG, JPEG, WebP).
CAPABILITIES = frozenset({"text", "image"})


@dataclass(frozen=True)
class Verdict:
    """The result of a check. ``categories`` names each category that blocked the content."""

    allowed: bool
    categories: tuple[str, ...] = ()
    scores: Mapping[str, float] = field(default_factory=dict)
    reason: str | None = None


@runtime_checkable
class GuardDriver(Driver, Protocol):
    """A content guard. A str is a text and bytes are an image."""

    def check(self, content: str | bytes, *, model: str | None = None) -> Verdict:
        """Raise ``ai-media.input.empty`` for empty content and ``ai-media.capability.missing``
        for a content type that the driver does not check."""
        ...


def image_mime(data: bytes) -> str | None:
    """The media type of PNG, JPEG or WebP bytes, or None."""
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def require_image(data: bytes) -> str:
    """The media type of image bytes. Raise ``ai-media.input.empty`` or ``.invalid``."""
    if not data:
        raise input_empty("guard", "image")
    mime = image_mime(data)
    if mime is None:
        raise LaunchwrightError(
            "ai-media.input.invalid",
            "guard takes PNG, JPEG or WebP image bytes",
            context={"kind": "guard"},
        )
    return mime
