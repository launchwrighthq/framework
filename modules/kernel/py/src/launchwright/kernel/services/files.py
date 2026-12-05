"""File hashing."""

from __future__ import annotations

import hashlib
import os


def hash_file(path: str | os.PathLike[str]) -> str:
    """The sha256 hex digest of the file at ``path``. ``hashlib.file_digest`` reads it in chunks."""
    with open(path, "rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest()
