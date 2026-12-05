"""The ``fake`` image driver: a one-colour PNG. The colour follows the prompt and the seed."""

from __future__ import annotations

import hashlib
import struct
import zlib
from collections.abc import Mapping
from typing import Any

from launchwright.ai_media.services.inputs import require_text
from launchwright.kernel import BaseDriver

from .contract import IMAGE_SPEC_VERSION, PNG_MAGIC, ImageParams, check_size


def _chunk(kind: bytes, data: bytes) -> bytes:
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))


def solid_png(width: int, height: int, rgb: tuple[int, int, int]) -> bytes:
    """An 8-bit RGB PNG of one colour."""
    row = b"\x00" + bytes(rgb) * width
    header = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return (
        PNG_MAGIC
        + _chunk(b"IHDR", header)
        + _chunk(b"IDAT", zlib.compress(row * height, 6))
        + _chunk(b"IEND", b"")
    )


class FakeImageDriver(BaseDriver):
    """Records each call in ``calls``. Without a seed the image still follows the prompt."""

    def __init__(self, cfg: Mapping[str, Any] | None = None) -> None:
        super().__init__("fake", IMAGE_SPEC_VERSION, ["seed", "negativePrompt"])
        self.calls: list[dict[str, Any]] = []

    def generate(self, prompt: str, params: ImageParams | None = None) -> bytes:
        text = require_text("image", "prompt", prompt)
        p = params or ImageParams()
        check_size("image", p.width, p.height)
        self.calls.append({"prompt": text, "params": p})
        digest = hashlib.sha256(f"{text}\0{p.seed}\0{p.negative_prompt}".encode()).digest()
        return solid_png(p.width, p.height, (digest[0], digest[1], digest[2]))
