"""Fetch, verify and write back weight blobs.

The order of the sources for one blob:

1. The blob in the cache, when it matches the lock.
2. A presigned URL from the signer (a broker signs it). The download streams with httpx and resumes
   ``<hex>.partial`` with a ``Range`` request. A 403, a 410 or a broken transfer asks the signer
   for a new URL, at most ``refreshes`` times.
3. The mirror, through ``StorageManager``: a presigned GET (streamed like step 2) or the storage
   stream of the blob, written to the partial file chunk by chunk.

Bytes that differ from the lock are deleted, and the next source is tried. When no source gives the
locked bytes, the fetch raises ``weights.digest.mismatch`` (a source gave other bytes) or
``weights.fetch.failed``. After a verified fetch from a URL, the blob is written back to the mirror
when the mirror does not hold it. A host with no mirror writes it back through a ``WriteBack``,
for example ``BrokerUploader``. No URL is logged or put in an error.
"""

from __future__ import annotations

import logging
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from enum import StrEnum
from functools import partial
from pathlib import Path
from typing import Literal

import httpx
from launchwright.kernel import LaunchwrightError
from launchwright.storage import StorageManager
from launchwright.weights.settings import WeightsSettings

from .cache import PartialBlob, Status, WeightCache, digest_mismatch
from .lock import LockedFile, WeightSet
from .mirror import Mirror

log = logging.getLogger("launchwright.weights")

#: Gives a presigned URL for one file of a set, or None when it has none.
UrlSigner = Callable[[WeightSet, LockedFile], str | None]

#: Writes one verified blob back to the store. True when it stored the blob, False when the
#: store held it already.
WriteBack = Callable[[LockedFile, Path], bool]

Source = Literal["cache", "url", "mirror"]


class _Outcome(StrEnum):
    DONE = "done"
    #: The URL lapsed or the transfer broke. A new URL can resume the partial file.
    LAPSED = "lapsed"
    #: The source cannot serve the blob.
    FAILED = "failed"
    #: The source sent more bytes than the lock allows.
    TOO_LARGE = "too_large"


@dataclass(frozen=True)
class FetchedFile:
    """One blob in the cache, and where its bytes came from."""

    path: str
    sha256: str
    source: Source
    blob: Path
    written_back: bool = False
    #: The error code of a failed write-back. The blob is still verified and in the cache.
    write_back_error: str | None = None


@dataclass(frozen=True)
class EnsuredSet:
    """A set whose blobs all match the lock, and its folder."""

    name: str
    digest: str
    folder: Path
    files: tuple[FetchedFile, ...]


@dataclass(frozen=True)
class VerifiedFile:
    set: str
    path: str
    sha256: str
    status: Status


@dataclass
class _Attempt:
    tried: list[str] = field(default_factory=list)
    mismatch: LaunchwrightError | None = None


class Weights:
    """The weight cache with its sources. Thread-safe and process-safe per blob."""

    def __init__(
        self,
        cache: WeightCache,
        *,
        mirror: Mirror | None = None,
        http: httpx.Client | None = None,
        rehash: bool = True,
        refreshes: int = 2,
        timeout_seconds: float = 600.0,
    ) -> None:
        self.cache = cache
        self.mirror = mirror
        self._own_http = http is None
        self.http = http if http is not None else httpx.Client(timeout=timeout_seconds)
        self.rehash = rehash
        self.refreshes = refreshes
        self.timeout_seconds = timeout_seconds

    def close(self) -> None:
        if self._own_http:
            self.http.close()

    def ensure(
        self,
        weight_set: WeightSet,
        signer: UrlSigner | None = None,
        write_back: WriteBack | None = None,
    ) -> EnsuredSet:
        """Fetch every blob of the set that is missing or wrong, then give the folder of the set."""
        files = tuple(
            self.fetch_file(weight_set, f, signer, write_back) for f in weight_set.files
        )
        folder = self.cache.materialize(weight_set)
        log.info("weights: set %s verified at %s", weight_set.name, weight_set.digest[:12])
        return EnsuredSet(weight_set.name, weight_set.digest, folder, files)

    def verify(self, weight_sets: Iterable[WeightSet]) -> list[VerifiedFile]:
        """Hash every cached blob of the sets. A blob that differs from the lock is deleted."""
        out: list[VerifiedFile] = []
        for weight_set in weight_sets:
            for file in weight_set.files:
                with self.cache.locked(file.sha256):
                    status = self.cache.check(file, rehash=True)
                out.append(VerifiedFile(weight_set.name, file.path, file.sha256, status))
        return out

    def fetch_file(
        self,
        weight_set: WeightSet,
        file: LockedFile,
        signer: UrlSigner | None = None,
        write_back: WriteBack | None = None,
    ) -> FetchedFile:
        """The verified blob of one file. Concurrent fetches of one blob wait on its flock.
        ``write_back`` serves a fetch from a URL when no mirror is configured."""
        with self.cache.locked(file.sha256):
            if self.cache.check(file, rehash=self.rehash) is Status.OK:
                return FetchedFile(file.path, file.sha256, "cache", self.cache.blob(file.sha256))
            attempt = _Attempt()
            if signer is not None:
                blob = self._from_urls(file, lambda: signer(weight_set, file), "url", attempt)
                if blob is not None:
                    written, error = self._write_back(file, blob, write_back)
                    return FetchedFile(file.path, file.sha256, "url", blob, written, error)
            if self.mirror is not None:
                blob = self._from_mirror(file, self.mirror, attempt)
                if blob is not None:
                    return FetchedFile(file.path, file.sha256, "mirror", blob)
        if attempt.mismatch is not None:
            raise attempt.mismatch
        raise LaunchwrightError(
            "weights.fetch.failed",
            f"no source gave {file.path} of set {weight_set.name}",
            context={
                "set": weight_set.name,
                "path": file.path,
                "sha256": file.sha256,
                "tried": attempt.tried,
            },
        )

    def _from_mirror(self, file: LockedFile, mirror: Mirror, attempt: _Attempt) -> Path | None:
        name = mirror.name
        if mirror.presign:
            return self._from_urls(file, lambda: mirror.url(file), name, attempt)
        stream = mirror.read(file)
        if stream is None:
            return None
        attempt.tried.append(name)
        with stream, PartialBlob(self.cache.partial(file.sha256), file) as partial:
            partial.reset()
            # Each chunk goes to the partial file as it arrives, so no blob is held whole.
            for chunk in stream:
                if not partial.write(chunk):
                    partial.path.unlink(missing_ok=True)
                    self._mismatch(attempt, file, partial.size + len(chunk), None, name)
                    return None
            return self._land(partial, name, attempt)

    def _from_urls(
        self,
        file: LockedFile,
        sign: Callable[[], str | None],
        name: str,
        attempt: _Attempt,
    ) -> Path | None:
        url = sign()
        if url is None:
            return None
        attempt.tried.append(name)
        refreshes = 0
        with PartialBlob(self.cache.partial(file.sha256), file) as partial:
            while True:
                outcome = self._download(url, partial, name)
                if outcome is _Outcome.DONE:
                    return self._land(partial, name, attempt)
                if outcome is _Outcome.TOO_LARGE:
                    partial.path.unlink(missing_ok=True)
                    self._mismatch(attempt, file, partial.size, None, name)
                    return None
                if outcome is _Outcome.FAILED or refreshes >= self.refreshes:
                    return None
                refreshes += 1
                url = sign()
                if url is None:
                    return None

    def _land(self, partial: PartialBlob, name: str, attempt: _Attempt) -> Path | None:
        try:
            return self.cache.land(partial)
        except LaunchwrightError as error:
            if error.code != "weights.digest.mismatch":
                raise
            log.warning(
                "weights: %s from %s differs from weights.lock; deleted", partial.file.path, name
            )
            error.context["source"] = name
            attempt.mismatch = error
            return None

    def _mismatch(
        self, attempt: _Attempt, file: LockedFile, size: int, sha256: str | None, name: str
    ) -> None:
        log.warning("weights: %s from %s passes the locked size; deleted", file.path, name)
        attempt.mismatch = digest_mismatch(
            file, actual_size=size, actual_sha256=sha256, source=name
        )

    def _download(self, url: str, partial: PartialBlob, name: str) -> _Outcome:
        """Append to the partial file from ``url``, with a Range request when it has bytes."""
        offset = partial.size
        if offset == partial.file.size:
            return _Outcome.DONE
        headers = {"Range": f"bytes={offset}-"} if offset else {}
        try:
            with self.http.stream(
                "GET", url, headers=headers, follow_redirects=True, timeout=self.timeout_seconds
            ) as response:
                status = response.status_code
                if status in (403, 410):
                    log.warning("weights: %s answered %s; signing again", name, status)
                    return _Outcome.LAPSED
                if status == 416 and offset:
                    log.warning("weights: %s refused the range; starting again", name)
                    partial.reset()
                    return _Outcome.LAPSED
                if status == 206 and offset and _range_start(response) == offset:
                    pass
                elif status == 200:
                    partial.reset()
                else:
                    log.warning("weights: %s answered %s", name, status)
                    return _Outcome.FAILED
                # Each chunk is written as it arrives, so a broken transfer keeps its bytes.
                for chunk in response.iter_bytes():
                    if not partial.write(chunk):
                        return _Outcome.TOO_LARGE
        except httpx.HTTPError as error:
            log.warning("weights: %s transfer broke (%s)", name, type(error).__name__)
            return _Outcome.LAPSED
        return _Outcome.DONE if partial.complete else _Outcome.LAPSED

    def _write_back(
        self, file: LockedFile, blob: Path, write_back: WriteBack | None
    ) -> tuple[bool, str | None]:
        """Write the blob back; a failure leaves the verified blob in the cache and gives its
        error code."""
        mirror = self.mirror
        if mirror is not None:
            if not mirror.write_back:
                return False, None
            action, name = partial(_mirror_put, mirror, file, blob), mirror.name
        elif write_back is not None:
            action, name = partial(write_back, file, blob), "broker"
        else:
            return False, None
        try:
            written = action()
        except LaunchwrightError as error:
            log.warning("weights: write-back of %s failed (%s)", file.path, error.code)
            return False, error.code
        except OSError as error:
            log.warning("weights: write-back of %s failed (%s)", file.path, type(error).__name__)
            return False, "weights.write_back.io"
        if written:
            log.info("weights: wrote %s back to %s", file.path, name)
        return written, None


def _mirror_put(mirror: Mirror, file: LockedFile, blob: Path) -> bool:
    if mirror.holds(file):
        return False
    mirror.put(file, blob)
    return True


def _range_start(response: httpx.Response) -> int | None:
    """The first byte of a ``Content-Range: bytes <start>-<end>/<total>`` header."""
    value = response.headers.get("content-range", "")
    unit, _, rest = value.partition(" ")
    start, _, _ = rest.partition("-")
    return int(start) if unit == "bytes" and start.isdigit() else None


def build_weights(
    settings: WeightsSettings,
    storage: StorageManager | None = None,
    *,
    http: httpx.Client | None = None,
) -> Weights:
    """A ``Weights`` from the ``weights`` section. A mirror needs the ``StorageManager``."""
    mirror: Mirror | None = None
    if settings.mirror is not None:
        if storage is None:
            raise LaunchwrightError(
                "weights.mirror.storage",
                "weights.mirror needs the storage module; install StorageProvider",
            )
        config = settings.mirror
        mirror = Mirror(
            storage,
            driver=config.driver,
            prefix=config.prefix,
            write_back=config.write_back,
            presign=config.presign,
            presign_seconds=config.presign_seconds,
        )
    return Weights(
        WeightCache(settings.root),
        mirror=mirror,
        http=http,
        rehash=settings.rehash,
        refreshes=settings.refreshes,
        timeout_seconds=settings.timeout_seconds,
    )
