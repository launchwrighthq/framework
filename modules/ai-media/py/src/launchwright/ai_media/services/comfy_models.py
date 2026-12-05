"""Model files that a ComfyUI graph loads by name, such as a LoRA of one call.

A staged file goes to ``<modelsRoot>/<folder>/lw/<sha256 12>-<name>``. The name holds the
content hash, so the same bytes give the same name, and two workers that stage one file write the
same target. The file is a hard link, or a copy when the link crosses devices.
"""

from __future__ import annotations

import errno
import os
import shutil
import uuid
from collections.abc import Callable
from pathlib import Path, PurePosixPath

from launchwright.kernel import LaunchwrightError, hash_file

Link = Callable[[Path, Path], None]


def folder_problem(folder: str) -> str | None:
    """Why ``folder`` is not a relative POSIX path inside the models root, or None."""
    if folder == "" or "\\" in folder or PurePosixPath(folder).is_absolute():
        return "it must be a relative POSIX path"
    if any(part in ("", ".", "..") for part in folder.split("/")):
        return "it has an empty, '.' or '..' segment"
    return None


def stage_model_file(
    driver: str, models_root: str | None, path: str | os.PathLike[str], folder: str, link: Link
) -> str:
    """Place ``path`` under ``<models_root>/<folder>/lw/`` and give the name a graph input takes."""
    context = {"driver": driver, "folder": folder}
    if models_root is None:
        raise LaunchwrightError(
            "ai-media.comfyui.models_root",
            f"{driver}: stage_model needs modelsRoot, the models folder of the ComfyUI server",
            context=context,
        )
    problem = folder_problem(folder)
    if problem is not None:
        raise LaunchwrightError(
            "ai-media.comfyui.models_folder",
            f"{driver}: the models folder {folder!r} is not valid: {problem}",
            context=context,
        )
    source = Path(path)
    try:
        name = f"lw/{hash_file(source)[:12]}-{source.name}"
        target = Path(models_root) / folder / name
        if not target.is_file():
            _place(source, target, link)
    except OSError as e:
        raise LaunchwrightError(
            "ai-media.comfyui.model_file",
            f"{driver}: cannot stage {source.name} in {folder}: {e.strerror}",
            context={**context, "file": str(source)},
        ) from e
    return name


def _place(source: Path, target: Path, link: Link) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    partial = target.with_name(f".{target.name}.{uuid.uuid4().hex}.tmp")
    try:
        try:
            link(source, partial)
        except OSError as e:
            if e.errno != errno.EXDEV:
                raise
            shutil.copyfile(source, partial)
        os.replace(partial, target)
    finally:
        partial.unlink(missing_ok=True)
