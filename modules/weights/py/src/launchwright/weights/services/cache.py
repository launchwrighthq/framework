"""The weight cache: blobs by sha256, verified before use, and one folder per set.

    <root>/blobs/sha256/<hex>            a blob whose bytes matched <hex>
    <root>/blobs/sha256/<hex>.verified   the marker; written only after the sha256 matched
    <root>/blobs/sha256/<hex>.partial    a download in flight, resumed by the next fetch
    <root>/blobs/sha256/<hex>.lock       the flock that one fetch of the blob holds
    <root>/sets/<name>/<digest>/         the files of a set, as relative symlinks to blobs

A blob whose size or sha256 differs from the lock is deleted, so no loader can open it.
"""

from __future__ import annotations

import fcntl
import hashlib
import logging
import os
import shutil
from collections.abc import Iterator
from contextlib import contextmanager
from enum import StrEnum
from pathlib import Path
from typing import BinaryIO

from launchwright.kernel import LaunchwrightError

from .lock import CHUNK, NAME_RE, SHA256_RE, LockedFile, WeightSet, hash_file, path_problem

log = logging.getLogger("launchwright.weights")

BLOBS = Path("blobs") / "sha256"
SETS = "sets"
MARKER = ".verified"
PARTIAL = ".partial"
LOCK = ".lock"


class Status(StrEnum):
    OK = "ok"
    MISSING = "missing"
    #: The blob differed from the lock and is deleted.
    MISMATCH = "mismatch"


def digest_mismatch(
    file: LockedFile, *, actual_size: int, actual_sha256: str | None, source: str
) -> LaunchwrightError:
    """The error ``weights.digest.mismatch``. It names no URL."""
    return LaunchwrightError(
        "weights.digest.mismatch",
        f"{file.path} from {source} differs from weights.lock; the bytes are deleted",
        context={
            "path": file.path,
            "source": source,
            "expected_size": file.size,
            "expected_sha256": file.sha256,
            "actual_size": actual_size,
            "actual_sha256": actual_sha256,
        },
    )


class PartialBlob:
    """Writes ``<hex>.partial`` and hashes the bytes as they arrive.

    Bytes already in the partial file are hashed first, so a download resumes at their end.
    """

    def __init__(self, path: Path, file: LockedFile) -> None:
        self.path = path
        self.file = file
        self._hash = hashlib.sha256()
        self.size = 0
        self._out: BinaryIO | None = None
        if path.is_file() and path.stat().st_size <= file.size:
            with path.open("rb") as existing:
                while chunk := existing.read(CHUNK):
                    self._hash.update(chunk)
                    self.size += len(chunk)
        else:
            path.unlink(missing_ok=True)

    def __enter__(self) -> PartialBlob:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._out = self.path.open("ab")
        return self

    def __exit__(self, *_: object) -> None:
        if self._out is not None:
            self._out.close()
            self._out = None

    def reset(self) -> None:
        """Start again at byte 0."""
        if self._out is None:
            raise LaunchwrightError("weights.partial.closed", "the partial blob is not open")
        self._out.seek(0)
        self._out.truncate()
        self._hash = hashlib.sha256()
        self.size = 0

    def write(self, chunk: bytes) -> bool:
        """Append ``chunk``. False when the bytes pass the locked size; nothing is written then."""
        if self._out is None:
            raise LaunchwrightError("weights.partial.closed", "the partial blob is not open")
        if self.size + len(chunk) > self.file.size:
            return False
        self._out.write(chunk)
        self._hash.update(chunk)
        self.size += len(chunk)
        return True

    @property
    def complete(self) -> bool:
        return self.size == self.file.size

    def matches(self) -> bool:
        return self.complete and self._hash.hexdigest() == self.file.sha256

    def sha256(self) -> str:
        return self._hash.hexdigest()

    def flush(self) -> None:
        if self._out is not None:
            self._out.flush()
            os.fsync(self._out.fileno())


class WeightCache:
    """The digest-addressed cache under one root folder."""

    def __init__(self, root: str | os.PathLike[str]) -> None:
        self.root = Path(root)

    def _named(self, sha256: str, suffix: str = "") -> Path:
        if not SHA256_RE.fullmatch(sha256):
            raise LaunchwrightError(
                "weights.sha256.invalid",
                "a blob name must be 64 lowercase hex digits",
                context={"sha256": sha256},
            )
        return self.root / BLOBS / f"{sha256}{suffix}"

    def blob(self, sha256: str) -> Path:
        return self._named(sha256)

    def marker(self, sha256: str) -> Path:
        return self._named(sha256, MARKER)

    def partial(self, sha256: str) -> Path:
        return self._named(sha256, PARTIAL)

    def set_folder(self, weight_set: WeightSet) -> Path:
        if not NAME_RE.fullmatch(weight_set.name):
            raise LaunchwrightError(
                "weights.set.invalid",
                "a set name must be lowercase letters, digits, '.', '_' or '-'",
                context={"set": weight_set.name},
            )
        return self.root / SETS / weight_set.name / weight_set.digest

    @contextmanager
    def locked(self, sha256: str) -> Iterator[None]:
        """Hold the flock of one blob. A second fetch of the blob waits here."""
        with self._flock(self._named(sha256, LOCK)):
            yield

    @contextmanager
    def _flock(self, path: Path) -> Iterator[None]:
        path.parent.mkdir(parents=True, exist_ok=True)
        fd = os.open(path, os.O_RDWR | os.O_CREAT, 0o644)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX)
            yield
        finally:
            fcntl.flock(fd, fcntl.LOCK_UN)
            os.close(fd)

    def discard(self, sha256: str) -> None:
        """Delete the blob and its marker. A partial download stays."""
        self.marker(sha256).unlink(missing_ok=True)
        self.blob(sha256).unlink(missing_ok=True)

    def check(self, file: LockedFile, *, rehash: bool) -> Status:
        """The state of the blob of ``file``. A blob that differs from the lock is deleted.

        With ``rehash`` false, a blob with its marker and the locked size is taken without a read.
        A blob without a marker is hashed, and gets the marker when it matches.
        """
        blob = self.blob(file.sha256)
        if not blob.is_file():
            self.marker(file.sha256).unlink(missing_ok=True)
            return Status.MISSING
        if blob.stat().st_size != file.size:
            self._refuse(file, "the size")
            return Status.MISMATCH
        marked = self._marked(file.sha256)
        if marked and not rehash:
            return Status.OK
        if hash_file(blob) != file.sha256:
            self._refuse(file, "the sha256")
            return Status.MISMATCH
        if not marked:
            self._write_marker(file.sha256)
        return Status.OK

    def land(self, partial: PartialBlob) -> Path:
        """Rename a matching partial file to its blob, then write the marker.

        A partial file that differs is deleted and raises ``weights.digest.mismatch``.
        """
        file = partial.file
        if not partial.matches():
            actual = partial.sha256() if partial.complete else None
            partial.path.unlink(missing_ok=True)
            raise digest_mismatch(
                file, actual_size=partial.size, actual_sha256=actual, source="download"
            )
        partial.flush()
        blob = self.blob(file.sha256)
        os.replace(partial.path, blob)
        self._write_marker(file.sha256)
        return blob

    def materialize(self, weight_set: WeightSet) -> Path:
        """The folder of a set, with one relative symlink per file. Every blob must be in place.

        The folder is built as ``<digest>.partial`` and renamed, so a reader sees all of it or none.
        """
        final = self.set_folder(weight_set)
        if self._set_ready(weight_set, final):
            return final
        with self._flock(final.with_name(f"{final.name}{LOCK}")):
            if self._set_ready(weight_set, final):
                return final
            staging = final.with_name(f"{final.name}{PARTIAL}")
            if staging.exists():
                shutil.rmtree(staging)
            for file in weight_set.files:
                problem = path_problem(file.path)
                if problem is not None:
                    raise LaunchwrightError(
                        "weights.path.invalid", problem, context={"path": file.path}
                    )
                link = staging / file.path
                link.parent.mkdir(parents=True, exist_ok=True)
                link.symlink_to(os.path.relpath(self.blob(file.sha256), link.parent))
            (staging / MARKER).write_text(weight_set.digest + "\n", encoding="utf-8")
            if final.exists():
                shutil.rmtree(final)
            os.replace(staging, final)
        return final

    def _set_ready(self, weight_set: WeightSet, folder: Path) -> bool:
        marker = folder / MARKER
        return marker.is_file() and marker.read_text(encoding="utf-8").strip() == weight_set.digest

    def _marked(self, sha256: str) -> bool:
        marker = self.marker(sha256)
        return marker.is_file() and marker.read_text(encoding="utf-8").strip() == sha256

    def _write_marker(self, sha256: str) -> None:
        marker = self.marker(sha256)
        tmp = marker.with_name(f"{marker.name}.{os.getpid()}.tmp")
        tmp.write_text(sha256 + "\n", encoding="utf-8")
        os.replace(tmp, marker)

    def _refuse(self, file: LockedFile, what: str) -> None:
        log.warning(
            "weights: cached blob of %s differs from weights.lock in %s; deleted", file.path, what
        )
        self.discard(file.sha256)
