"""Copy a large staged blob to its content key, and check it on the way.

S3 and R2 refuse a ``CopyObject`` of a source above 5 GB, so a blob that came up in parts cannot
take ``driver.copy``. The broker streams the staged object once: it hashes each chunk and puts it
into a new multipart upload at the content key. The upload completes only when the size and the
sha256 match, so the content key never holds other bytes. Any failure aborts the upload.
"""

from __future__ import annotations

import hashlib

from launchwright.kernel import LaunchwrightError
from launchwright.storage import MultipartStorageDriver, open_stream


def upload_invalid(sha256: str, reason: str) -> LaunchwrightError:
    return LaunchwrightError(
        "gpu.broker.weight_upload",
        f"the written-back blob {reason}",
        context={"sha256": sha256, "reason": reason},
    )


class _Parts:
    """The parts of one multipart upload, cut from a stream of chunks."""

    def __init__(self, driver: MultipartStorageDriver, key: str, part_bytes: int) -> None:
        self.driver = driver
        self.key = key
        self.part_bytes = part_bytes
        self.upload_id = driver.create_multipart(key)
        self.number = 0
        self.buffer = bytearray()

    def add(self, chunk: bytes) -> None:
        self.buffer += chunk
        while len(self.buffer) >= self.part_bytes:
            self._send(bytes(self.buffer[: self.part_bytes]))
            del self.buffer[: self.part_bytes]

    def complete(self) -> None:
        if self.buffer or self.number == 0:
            self._send(bytes(self.buffer))
        self.driver.complete_multipart(self.key, self.upload_id)

    def _send(self, body: bytes) -> None:
        self.number += 1
        self.driver.upload_part(self.key, self.upload_id, self.number, body)


def copy_verified(
    driver: MultipartStorageDriver,
    source: str,
    target: str,
    *,
    sha256: str,
    size: int,
    part_bytes: int,
) -> None:
    """Copy ``source`` to ``target`` in parts of ``part_bytes``. Raise
    ``gpu.broker.weight_upload`` when the source is missing or its size or sha256 differs."""
    stream = open_stream(driver, source)
    if stream is None:
        raise upload_invalid(sha256, "is missing or has another size")
    parts = _Parts(driver, target, part_bytes)
    try:
        digest = hashlib.sha256()
        total = 0
        with stream:
            for chunk in stream:
                total += len(chunk)
                if total > size:
                    raise upload_invalid(sha256, "is missing or has another size")
                digest.update(chunk)
                parts.add(chunk)
        if total != size:
            raise upload_invalid(sha256, "is missing or has another size")
        if digest.hexdigest() != sha256:
            raise upload_invalid(sha256, "has another sha256")
        parts.complete()
    except Exception:
        driver.abort_multipart(target, parts.upload_id)
        raise
