"""Media inputs: a path or the bytes themselves."""

from __future__ import annotations

from pathlib import Path

from .errors import input_empty, input_not_found

#: A media input. A ``str`` or a ``Path`` is a file path. ``bytes`` is the media itself.
MediaInput = str | Path | bytes


def read_media(kind: str, media: MediaInput) -> tuple[bytes, str]:
    """The bytes and a file name of an input. Raise ``ai-media.input.not_found`` or ``.empty``."""
    if isinstance(media, bytes):
        data, name = media, "input.bin"
    else:
        path = Path(media)
        if not path.is_file():
            raise input_not_found(path)
        data, name = path.read_bytes(), path.name
    if not data:
        raise input_empty(kind, "media input")
    return data, name


def require_text(kind: str, what: str, text: str) -> str:
    """The text without outer spaces. Raise ``ai-media.input.empty`` for a blank text."""
    stripped = text.strip()
    if not stripped:
        raise input_empty(kind, what)
    return stripped
