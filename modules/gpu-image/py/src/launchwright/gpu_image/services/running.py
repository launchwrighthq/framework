"""The one reader of the code that a GPU host runs.

Each field comes from the overlay that ``current`` points at, then from ``image.json``, then
``dev``. The release follows the code: an overlay without a release gives ``dev``, and the
release of ``image.json`` never names the code of an overlay.
"""

from __future__ import annotations

import json
import re
from collections.abc import Mapping
from dataclasses import asdict, dataclass
from pathlib import Path, PurePosixPath
from typing import Any

from launchwright.kernel import DEV_RELEASE, RELEASE_ID, LaunchwrightError

from .overlay import MANIFEST, linked_code
from .recipes import IMAGE_FILE, NAME
from .tags import HASH

HOST_ROOT = str(PurePosixPath(IMAGE_FILE).parent)
IMAGE_NAME = PurePosixPath(IMAGE_FILE).name
FIELDS = ("target", "base", "code", "release")


@dataclass(frozen=True)
class RunningCode:
    """The target, the base half ``B``, the code half ``C`` and the release id of a host."""

    target: str
    base: str
    code: str
    release: str

    def as_dict(self) -> dict[str, str]:
        return asdict(self)


def _valid(field: str, value: str) -> bool:
    if field == "target":
        return re.match(NAME, value) is not None
    if field == "release":
        return value == DEV_RELEASE or RELEASE_ID.match(value) is not None
    return HASH.match(value) is not None


def _fields(path: Path) -> dict[str, str] | None:
    """The fields of an ``image.json`` or ``lw-overlay.json``, or None when the file is missing.

    Raise ``gpu-image.identity.invalid`` for a file that is not JSON or holds a bad value.
    """
    try:
        raw: Any = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return None
    except (OSError, ValueError) as error:
        raise LaunchwrightError(
            "gpu-image.identity.invalid", f"cannot read {path}", context={"path": str(path)}
        ) from error
    if not isinstance(raw, Mapping):
        raise LaunchwrightError(
            "gpu-image.identity.invalid", f"{path} is not an object", context={"path": str(path)}
        )
    found = {key: raw[key] for key in FIELDS if raw.get(key) is not None}
    bad = sorted(k for k, v in found.items() if not (isinstance(v, str) and _valid(k, v)))
    if bad:
        raise LaunchwrightError(
            "gpu-image.identity.invalid",
            f"{path} holds a bad {', '.join(bad)}",
            context={"path": str(path), "fields": bad},
        )
    return found


def read_image_file(path: str | Path) -> dict[str, str] | None:
    """The fields of an ``image.json``: ``target`` and ``base``, and ``code`` and ``release`` in
    an ``img-<B>-<C>`` image. None when the file is missing."""
    return _fields(Path(path))


def running_code(root: str | Path = HOST_ROOT) -> RunningCode:
    """The code that the host with release root ``root`` runs."""
    folder = Path(root)
    image = read_image_file(folder / IMAGE_NAME) or {}
    code = linked_code(folder, folder / "current")
    overlay = _fields(folder / "releases" / code / MANIFEST) if code else None
    if overlay is not None:
        release = overlay.get("release", DEV_RELEASE)
    else:
        code = code or image.get("code")
        release = image.get("release", DEV_RELEASE) if code == image.get("code") else DEV_RELEASE
    found = overlay or {}
    return RunningCode(
        target=found.get("target") or image.get("target") or DEV_RELEASE,
        base=found.get("base") or image.get("base") or DEV_RELEASE,
        code=code or DEV_RELEASE,
        release=release,
    )
