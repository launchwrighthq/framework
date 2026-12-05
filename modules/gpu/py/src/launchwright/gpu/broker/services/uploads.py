"""Weight write-back: a host that fetched a blob from its source puts it back into the store.

The host uploads to ``<prefix>/staging/<host>/<sha256>``: one PUT signed to the sha256 when the
store has the capability ``checksum``, or the part URLs of a multipart upload above
``multipart_bytes``. The commit checks the size and the sha256 of the staged object and stores it
at ``<prefix>/sha256/<hex>``. A single PUT takes ``driver.copy``; a multipart blob takes
``copy_verified``, because S3 refuses a ``CopyObject`` above 5 GB. Each host has its own staging
key and the target key is the content hash, so two hosts that commit one blob write the same
bytes. The mark of each open multipart upload (``upload_marks.py``) lets a commit, an abort or a
later grant abort it, so no part stays billed in the bucket.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime

from launchwright.kernel import LaunchwrightError
from launchwright.storage import (
    MAX_PARTS,
    ChecksumStorageDriver,
    MultipartStorageDriver,
    StorageDriver,
    object_sha256,
)

from .upload_marks import UploadMark, UploadMarks
from .verified_copy import copy_verified, upload_invalid
from .wire import (
    WeightAbortBody,
    WeightCommitBody,
    WeightCommitReply,
    WeightUploadBody,
    WeightUploadReply,
)


@dataclass(frozen=True)
class UploadLimits:
    """A blob above ``multipart_bytes`` goes up in parts of ``part_bytes`` at least. A grant
    aborts each open upload whose mark is older than ``stale_seconds``."""

    multipart_bytes: int = 5 << 30
    part_bytes: int = 64 << 20
    stale_seconds: int = 86_400

    def part_size(self, size: int) -> int:
        return max(self.part_bytes, -(-size // MAX_PARTS))


class WeightUploads:
    """Upload grants and commits of weight blobs in one storage driver under ``prefix``."""

    def __init__(
        self,
        driver: StorageDriver,
        prefix: str,
        limits: UploadLimits,
        expires_in: int,
        clock: Callable[[], datetime],
        max_bytes: int | None = None,
    ) -> None:
        self.max_bytes = max_bytes
        self.driver = driver
        self.prefix = prefix.rstrip("/")
        self.limits = limits
        self.expires_in = expires_in
        self.clock = clock

    def blob_key(self, sha256: str) -> str:
        return f"{self.prefix}/sha256/{sha256}"

    def staging_key(self, host_id: str, sha256: str) -> str:
        return f"{self.prefix}/staging/{host_id}/{sha256}"

    def stored(self, sha256: str, size: int) -> bool:
        info = self.driver.head(self.blob_key(sha256))
        return info is not None and info.size == size

    def grant(self, host_id: str, body: WeightUploadBody) -> WeightUploadReply:
        """The upload URLs. Raise ``gpu.broker.weight_too_large`` above ``max_bytes``, before
        any store call, and ``gpu.broker.weight_stored`` when the store holds the blob."""
        if self.max_bytes is not None and body.size > self.max_bytes:
            raise LaunchwrightError(
                "gpu.broker.weight_too_large",
                f"the blob has {body.size} bytes, above the upload limit of {self.max_bytes}",
                context={"sha256": body.sha256, "size": body.size, "max": self.max_bytes},
            )
        if self.stored(body.sha256, body.size):
            raise LaunchwrightError(
                "gpu.broker.weight_stored",
                "the store already holds the blob",
                context={"sha256": body.sha256},
            )
        key = self.staging_key(host_id, body.sha256)
        if body.size > self.limits.multipart_bytes or body.upload_id is not None:
            return self._parts(host_id, key, body)
        reply = WeightUploadReply(sha256=body.sha256, expires_in=self.expires_in)
        driver = self.driver
        if driver.supports("checksum") and isinstance(driver, ChecksumStorageDriver):
            put = driver.presign_checked(key, sha256=body.sha256, expires_in=self.expires_in)
            return reply.model_copy(update={"url": put.url, "headers": dict(put.headers)})
        url = driver.presign(key, method="PUT", expires_in=self.expires_in)
        return reply.model_copy(update={"url": url})

    def _multipart(self) -> MultipartStorageDriver:
        driver = self.driver
        if driver.supports("multipart") and isinstance(driver, MultipartStorageDriver):
            return driver
        raise LaunchwrightError(
            "gpu.broker.weight_store",
            f"storage driver '{driver.name}' has no multipart upload for a large blob",
            context={"driver": driver.name},
        )

    def _marks(self) -> UploadMarks:
        return UploadMarks(self._multipart(), self.prefix)

    def _upload_id(self, host_id: str, key: str, body: WeightUploadBody) -> str:
        """The upload of the grant. A new one aborts the open upload of the same blob and each
        stale one. A known one must match the mark, so a swept upload is never reused."""
        marks = self._marks()
        if body.upload_id is not None:
            mark = marks.get(host_id, body.sha256)
            if mark is None or mark.upload_id != body.upload_id:
                raise upload_invalid(body.sha256, "has no open upload")
            return body.upload_id
        marks.sweep(self.clock(), self.limits.stale_seconds)
        marks.abort(host_id, body.sha256)
        return marks.driver.create_multipart(key, metadata={"sha256": body.sha256})

    def _parts(self, host_id: str, key: str, body: WeightUploadBody) -> WeightUploadReply:
        driver = self._multipart()
        upload_id = self._upload_id(host_id, key, body)
        self._marks().put(host_id, body.sha256, UploadMark(key=key, upload_id=upload_id))
        part = self.limits.part_size(body.size)
        count = -(-body.size // part)
        urls = [
            driver.presign_part(key, upload_id, number, expires_in=self.expires_in)
            for number in range(1, count + 1)
        ]
        return WeightUploadReply(
            sha256=body.sha256,
            expires_in=self.expires_in,
            parts=urls,
            part_bytes=part,
            upload_id=upload_id,
        )

    def commit(self, host_id: str, body: WeightCommitBody) -> WeightCommitReply:
        """Check the staged blob and store it at its content key. Raise
        ``gpu.broker.weight_upload`` when it is missing or its size or sha256 differs. The
        staging object and the upload are gone afterwards in every case."""
        key = self.staging_key(host_id, body.sha256)
        try:
            if body.upload_id is None:
                self._commit_put(key, body)
            else:
                self._commit_parts(host_id, key, body, body.upload_id)
        finally:
            self.driver.delete(key)
        return WeightCommitReply(sha256=body.sha256, stored=True)

    def abort(self, host_id: str, body: WeightAbortBody) -> None:
        """Drop the open upload of the host for the blob and its staged object."""
        self._marks().abort(host_id, body.sha256)
        self._multipart().abort_multipart(self.staging_key(host_id, body.sha256), body.upload_id)
        self.driver.delete(self.staging_key(host_id, body.sha256))

    def _commit_put(self, key: str, body: WeightCommitBody) -> None:
        info = self.driver.head(key)
        if info is None or info.size != body.size:
            raise upload_invalid(body.sha256, "is missing or has another size")
        if object_sha256(self.driver, key) != body.sha256:
            raise upload_invalid(body.sha256, "has another sha256")
        if not self.stored(body.sha256, body.size):
            self.driver.copy(key, self.blob_key(body.sha256))

    def _commit_parts(
        self, host_id: str, key: str, body: WeightCommitBody, upload_id: str
    ) -> None:
        driver = self._multipart()
        marks = UploadMarks(driver, self.prefix)
        try:
            driver.complete_multipart(key, upload_id)
        except LaunchwrightError as error:
            driver.abort_multipart(key, upload_id)
            marks.abort(host_id, body.sha256)
            if error.code.startswith("storage.multipart"):
                raise upload_invalid(body.sha256, "has no complete upload") from error
            raise
        marks.drop(host_id, body.sha256)
        if self.stored(body.sha256, body.size):
            return
        target = self.blob_key(body.sha256)
        part = self.limits.part_size(body.size)
        copy_verified(driver, key, target, sha256=body.sha256, size=body.size, part_bytes=part)
