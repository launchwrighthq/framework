"""The code tree: the files of the code paths, as the code half of a tag and an overlay hold them.

The walk skips caches (``__pycache__``, ``*.pyc``, ``.git``, ``.venv``, ``node_modules``, tool
caches). A ``.env*`` file in a code path raises ``gpu-image.code.env_file``: an environment file
never goes into an image or an overlay.
"""

from __future__ import annotations

import hashlib
import os
import stat
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path

from launchwright.kernel import LaunchwrightError, hash_file

from .recipes import relative_path

SKIPPED_DIRS = frozenset(
    {
        "__pycache__",
        ".git",
        ".hg",
        ".venv",
        "node_modules",
        ".mypy_cache",
        ".pytest_cache",
        ".ruff_cache",
    }
)
SKIPPED_SUFFIXES = (".pyc", ".pyo")


@dataclass(frozen=True)
class TreeEntry:
    """One file or symlink of the code tree. ``path`` is relative to the project root."""

    path: str
    kind: str
    #: The sha256 of the bytes of a file, or of the target text of a symlink.
    sha256: str
    executable: bool
    size: int
    #: The target of a symlink, else "".
    target: str = ""

    def line(self) -> str:
        """The manifest line of this entry."""
        if self.kind == "link":
            return f"link {self.sha256} {self.path} -> {self.target}"
        return f"file {self.sha256} {'x' if self.executable else '-'} {self.path}"


def _entry(root: Path, path: Path) -> TreeEntry | None:
    name = path.name
    rel = path.relative_to(root).as_posix()
    if name.startswith(".env"):
        raise LaunchwrightError(
            "gpu-image.code.env_file",
            f"{rel} is an environment file; it never goes into an image or an overlay",
            context={"path": rel},
        )
    if name.endswith(SKIPPED_SUFFIXES):
        return None
    info = path.lstat()
    if stat.S_ISLNK(info.st_mode):
        target = os.readlink(path)
        resolved = (path.parent / target).resolve()
        if os.path.isabs(target) or not resolved.is_relative_to(root):
            raise LaunchwrightError(
                "gpu-image.code.link",
                f"{rel} links outside the project: {target}",
                context={"path": rel, "target": target},
            )
        digest = hashlib.sha256(target.encode("utf-8")).hexdigest()
        return TreeEntry(rel, "link", digest, False, 0, target)
    if not stat.S_ISREG(info.st_mode):
        return None
    executable = bool(info.st_mode & stat.S_IXUSR)
    return TreeEntry(rel, "file", hash_file(path), executable, info.st_size)


def code_tree(root: str | Path, paths: Sequence[str]) -> list[TreeEntry]:
    """Every file and symlink under the code paths, sorted by path.

    Raise ``gpu-image.code.missing`` for a path that does not exist.
    """
    project = Path(root).resolve()
    found: dict[str, TreeEntry] = {}
    for raw in paths:
        try:
            rel = relative_path(raw)
        except ValueError as error:
            raise LaunchwrightError(
                "gpu-image.code.path", str(error), context={"path": raw}
            ) from error
        start = project / rel
        if not start.exists() and not start.is_symlink():
            raise LaunchwrightError(
                "gpu-image.code.missing",
                f"code path {rel} does not exist under {project}",
                context={"path": rel, "root": str(project)},
            )
        if start.is_symlink() or start.is_file():
            entry = _entry(project, start)
            if entry is not None:
                found[entry.path] = entry
            continue
        for folder, dirs, files in os.walk(start, followlinks=False):
            base = Path(folder)
            kept = []
            for name in sorted(dirs):
                child = base / name
                if name in SKIPPED_DIRS:
                    continue
                if child.is_symlink():
                    entry = _entry(project, child)
                    if entry is not None:
                        found[entry.path] = entry
                    continue
                kept.append(name)
            dirs[:] = kept
            for name in sorted(files):
                entry = _entry(project, base / name)
                if entry is not None:
                    found[entry.path] = entry
    return [found[key] for key in sorted(found)]
