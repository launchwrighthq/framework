"""Auto pull and prune.

``pull_image`` takes the image of the current tree: ``img-<B>-<C>`` when the registry has it,
else ``base-<B>`` (the code then comes from an overlay or a mount). One pull runs at a time per
lock file. A pull needs free disk of ``floor`` times the compressed size; below it the pull
prunes older tags of the repository once and refuses when the space is still short. After a
pull, ``prune`` drops older ``img-*`` and ``base-*`` tags of the repository.
"""

from __future__ import annotations

import errno
import fcntl
import logging
import os
from collections.abc import Iterator, Sequence
from contextlib import contextmanager
from dataclasses import dataclass, field
from enum import StrEnum
from pathlib import Path

from launchwright.gpu_image.drivers.docker.contract import DockerClient, ImageInfo
from launchwright.kernel import LaunchwrightError

from .tags import BASE_TAG, IMAGE_TAG, ImageTags

log = logging.getLogger("launchwright.gpu_image")

DEFAULT_FLOOR = 2.5


class PullMode(StrEnum):
    #: The local Docker already had the image of the tree.
    PRESENT = "present"
    #: ``img-<B>-<C>`` was pulled.
    IMAGE = "image"
    #: Only ``base-<B>`` exists for the tree. The code half comes from an overlay or a mount.
    BASE = "base"


@dataclass(frozen=True)
class PruneResult:
    removed: list[str] = field(default_factory=list)
    kept: list[str] = field(default_factory=list)
    #: Tags a container uses. Prune leaves them.
    in_use: list[str] = field(default_factory=list)


@dataclass(frozen=True)
class PullResult:
    mode: PullMode
    #: The reference the local Docker now holds for this tree.
    ref: str
    tags: ImageTags
    #: The reference given ``local_tag``, or None.
    local_ref: str | None
    compressed: int = 0
    free: int = 0
    prune: PruneResult = field(default_factory=PruneResult)

    @property
    def needs_overlay(self) -> bool:
        """True when the image holds no code of this tree: apply the overlay of ``tags.code``."""
        return self.mode is PullMode.BASE or (
            self.mode is PullMode.PRESENT and self.ref == self.tags.base_ref
        )


@contextmanager
def file_lock(
    path: str | Path, *, wait: bool = False, busy: str = "gpu-image.pull.busy"
) -> Iterator[None]:
    """Hold an exclusive ``flock`` on ``path``. Raise the error code ``busy`` when another
    process holds it and ``wait`` is false."""
    lock_path = Path(path)
    lock_path.parent.mkdir(parents=True, exist_ok=True)
    handle = lock_path.open("a+b")
    try:
        try:
            fcntl.flock(handle.fileno(), fcntl.LOCK_EX if wait else fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as error:
            if error.errno not in (errno.EWOULDBLOCK, errno.EAGAIN):
                raise LaunchwrightError(
                    "gpu-image.lock.failed",
                    f"cannot lock {lock_path}",
                    context={"lock": str(lock_path)},
                ) from error
            raise LaunchwrightError(
                busy,
                f"another process holds {lock_path}",
                context={"lock": str(lock_path)},
            ) from error
        handle.seek(0)
        handle.truncate()
        handle.write(f"{os.getpid()}\n".encode())
        handle.flush()
        yield
    finally:
        handle.close()


def prunable(tag: str) -> bool:
    """True for the tags this module makes: ``img-<B>-<C>`` and ``base-<B>``."""
    return bool(IMAGE_TAG.match(tag) or BASE_TAG.match(tag))


def prune(
    docker: DockerClient, repository: str, *, protect: Sequence[str] = (), keep: int = 1
) -> PruneResult:
    """Remove older ``img-*`` and ``base-*`` tags of one repository.

    The tags in ``protect`` stay. Of the other tags, the ``keep`` newest of each kind stay, so a
    host can go back one release. Tags of other names are never touched.
    """
    if keep < 0:
        raise LaunchwrightError("gpu-image.prune.invalid", "keep must be 0 or more")
    rows = [row for row in docker.images(repository) if prunable(row.tag)]
    protected = set(protect)
    kept: list[str] = []
    removed: list[str] = []
    used: list[str] = []
    for kind in (IMAGE_TAG, BASE_TAG):
        mine: list[ImageInfo] = sorted(
            (row for row in rows if kind.match(row.tag)),
            key=lambda row: (row.created, row.tag),
            reverse=True,
        )
        spare = keep
        for row in mine:
            if row.ref in protected:
                kept.append(row.ref)
                continue
            if spare > 0:
                spare -= 1
                kept.append(row.ref)
                continue
            try:
                if docker.remove(row.ref):
                    removed.append(row.ref)
            except LaunchwrightError as error:
                if error.code != "gpu-image.docker.in_use":
                    raise
                used.append(row.ref)
    if removed:
        log.info("prune %s: removed %d tags", repository, len(removed))
    return PruneResult(sorted(removed), sorted(kept), sorted(used))


def _remote(docker: DockerClient, ref: str) -> int | None:
    try:
        return docker.compressed_size(ref)
    except LaunchwrightError as error:
        if error.code != "gpu-image.docker.not_found":
            raise
        return None


def pull_image(
    docker: DockerClient,
    tags: ImageTags,
    *,
    lock: str | Path,
    floor: float = DEFAULT_FLOOR,
    keep: int = 1,
    local_tag: str | None = None,
    wait: bool = False,
) -> PullResult:
    """Pull the image of the tree, with the lock, the disk floor and a prune after the pull."""
    if floor < 1:
        raise LaunchwrightError("gpu-image.pull.invalid", "the disk floor must be 1 or more")
    with file_lock(lock, wait=wait):
        local_ref = f"{tags.repository}:{local_tag}" if local_tag else None
        protect = [tags.image_ref, tags.base_ref]
        for present in (tags.image_ref, tags.base_ref):
            if docker.inspect(present) is None:
                continue
            if present == tags.base_ref and _remote(docker, tags.image_ref) is not None:
                break
            if local_ref:
                docker.tag(present, local_ref)
            return PullResult(PullMode.PRESENT, present, tags, local_ref)

        mode, ref = PullMode.IMAGE, tags.image_ref
        compressed = _remote(docker, ref)
        if compressed is None:
            mode, ref = PullMode.BASE, tags.base_ref
            compressed = _remote(docker, ref)
        if compressed is None:
            raise LaunchwrightError(
                "gpu-image.pull.missing",
                f"the registry has neither {tags.image_tag} nor {tags.base_tag} "
                f"of {tags.repository}; run lw gpu build",
                context={"image": tags.image_ref, "base": tags.base_ref},
            )
        need = int(compressed * floor)
        free = docker.disk_free()
        pruned = PruneResult()
        if free < need:
            pruned = prune(docker, tags.repository, protect=protect, keep=0)
            free = docker.disk_free()
        if free < need:
            raise LaunchwrightError(
                "gpu-image.pull.disk",
                f"{ref} needs {need} free bytes ({floor}x its compressed size {compressed}); "
                f"{free} are free",
                context={"ref": ref, "need": need, "free": free, "compressed": compressed},
            )
        log.info("pull %s (%d compressed bytes, %d free)", ref, compressed, free)
        docker.pull(ref)
        if local_ref:
            docker.tag(ref, local_ref)
        after = prune(docker, tags.repository, protect=[*protect, ref], keep=keep)
        merged = PruneResult(sorted({*pruned.removed, *after.removed}), after.kept, after.in_use)
        return PullResult(mode, ref, tags, local_ref, compressed, free, merged)
