"""The ``storage`` driver kind: interface, capabilities and spec version."""

from __future__ import annotations

import hashlib
from collections.abc import Callable, Iterator, Mapping
from dataclasses import dataclass, field
from datetime import datetime
from types import TracebackType
from typing import Any, BinaryIO, Literal, Protocol, Self, runtime_checkable

from launchwright.kernel import Driver, LaunchwrightError

STORAGE_SPEC_VERSION = "1"

#: ``presign``: URLs without credentials. ``multipart``: large streams go up in parts, and the
#: driver gives the multipart calls of ``MultipartStorageDriver``.
#: ``copyServerSide``: ``copy`` does not move the bytes through this process.
#: ``stream``: ``get_stream`` gives the body in chunks as they arrive, never the whole object.
#: ``checksum``: ``presign_checked`` signs a PUT to a SHA-256, and ``checksum`` reads the SHA-256
#: that the store computed (``ChecksumStorageDriver``).
CAPABILITIES = frozenset({"presign", "multipart", "copyServerSide", "stream", "checksum"})

#: The part numbers of a multipart upload: 1 to 10000, as S3 allows.
MAX_PARTS = 10_000

#: The smallest part that S3 accepts in a multipart upload: 5 MiB. Only the last part may be
#: smaller. S3 refuses a smaller part at CompleteMultipartUpload with ``EntityTooSmall``.
MIN_PART_SIZE = 5 * 1024 * 1024

#: The default of the driver key ``streamChunkBytes``: the chunk size of ``get_stream`` when the
#: caller gives none, 1 MiB.
STREAM_CHUNK = 1 << 20

#: An object body. A string is written as UTF-8. A file object is read to its end.
StorageBody = bytes | str | BinaryIO


@dataclass(frozen=True)
class ObjectInfo:
    key: str
    size: int
    content_type: str | None = None
    etag: str | None = None
    last_modified: datetime | None = None
    metadata: Mapping[str, str] = field(default_factory=dict)


class ObjectStream:
    """The body of one object as chunks. Iterate it once; ``close`` (or the ``with`` block) frees
    the file or the connection. Iterating to the end also closes it."""

    def __init__(self, chunks: Iterator[bytes], close: Callable[[], None]) -> None:
        self._chunks = chunks
        self._close = close
        self.closed = False

    def __iter__(self) -> Iterator[bytes]:
        try:
            for chunk in self._chunks:
                if chunk:
                    yield chunk
        finally:
            self.close()

    def close(self) -> None:
        if not self.closed:
            self.closed = True
            self._close()

    def __enter__(self) -> Self:
        return self

    def __exit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        tb: TracebackType | None,
    ) -> None:
        self.close()


@runtime_checkable
class StorageDriver(Driver, Protocol):
    """An object store. Keys follow the ``key`` rule of ``contracts/storage-keys.schema.json``."""

    def put(
        self,
        key: str,
        body: StorageBody,
        *,
        content_type: str | None = None,
        cache_control: str | None = None,
        metadata: Mapping[str, str] | None = None,
        provider_options: Mapping[str, Mapping[str, Any]] | None = None,
    ) -> None: ...

    def get(self, key: str) -> bytes | None:
        """The object body, or None when the key does not exist."""
        ...

    def head(self, key: str) -> ObjectInfo | None: ...

    def delete(self, key: str) -> None:
        """Delete one object. A missing key is not an error."""
        ...

    def delete_prefix(self, prefix: str) -> int:
        """Delete every object whose key starts with ``prefix``. Return the count."""
        ...

    def copy(
        self,
        source: str,
        target: str,
        *,
        metadata: Mapping[str, str] | None = None,
        checksum: bool = True,
        content_type: str | None = None,
    ) -> None:
        """Copy one object. Raise ``storage.not_found`` when ``source`` does not exist.

        ``metadata`` replaces the user metadata of the target. None keeps the metadata of the
        source. ``content_type`` sets the content type of the target. None keeps the content
        type of the source. The cache control comes from the source.
        ``checksum`` True makes a store that computes checksums (``s3``) compute a SHA-256 of the
        target. A copy in parts (``s3`` above 5 GiB) gets one SHA-256 per part, so ``checksum``
        of the target gives None and ``object_sha256`` hashes the body. False sends no checksum
        request, for a store that refuses one.
        """
        ...

    def list(self, prefix: str) -> Iterator[ObjectInfo]:
        """Every object whose key starts with ``prefix``. The order is not fixed."""
        ...

    def presign(
        self,
        key: str,
        *,
        method: Literal["GET", "PUT"],
        expires_in: int,
        content_type: str | None = None,
    ) -> str:
        """A URL for one request without credentials. Needs the capability ``presign``."""
        ...


@runtime_checkable
class StreamingStorageDriver(StorageDriver, Protocol):
    """A driver with the capability ``stream``."""

    def get_stream(self, key: str, *, chunk_size: int | None = None) -> ObjectStream | None:
        """The body in chunks of at most ``chunk_size`` bytes, or None for a missing key. None
        takes the ``streamChunkBytes`` of the driver."""
        ...


@runtime_checkable
class MultipartStorageDriver(StorageDriver, Protocol):
    """A driver with the capability ``multipart``. The object exists only after
    ``complete_multipart``. A part URL is a credential for its lifetime: never log it."""

    def create_multipart(
        self,
        key: str,
        *,
        content_type: str | None = None,
        metadata: Mapping[str, str] | None = None,
    ) -> str:
        """Start an upload and return its upload id."""
        ...

    def presign_part(self, key: str, upload_id: str, number: int, *, expires_in: int) -> str:
        """A PUT URL for part ``number`` (1 to 10000). Needs ``presign`` too."""
        ...

    def upload_part(self, key: str, upload_id: str, number: int, body: bytes) -> None: ...

    def complete_multipart(self, key: str, upload_id: str) -> None:
        """Join the parts that the store holds, in part order. Raise ``storage.multipart.empty``
        when no part arrived, and ``storage.multipart.unknown`` for an unknown upload id.
        S3 refuses a part under ``MIN_PART_SIZE`` that is not the last (``EntityTooSmall``)."""
        ...

    def abort_multipart(self, key: str, upload_id: str) -> None:
        """Drop the upload and its parts. An unknown upload id is not an error."""
        ...


@dataclass(frozen=True)
class CheckedPut:
    """A PUT URL signed to one SHA-256, and the headers that the client must send with it."""

    url: str
    headers: Mapping[str, str]


@runtime_checkable
class ChecksumStorageDriver(StorageDriver, Protocol):
    """A driver with the capability ``checksum``."""

    def presign_checked(
        self, key: str, *, sha256: str, expires_in: int, content_type: str | None = None
    ) -> CheckedPut:
        """A PUT URL that the store accepts only for a body with this SHA-256 (hex)."""
        ...

    def checksum(self, key: str) -> str | None:
        """The SHA-256 (hex) that the store computed over the whole object, or None when the
        store keeps none for it. Raise ``storage.not_found`` for a missing key."""
        ...


def object_sha256(driver: StorageDriver, key: str) -> str | None:
    """The SHA-256 (hex) of the stored bytes, or None for a missing key.

    It reads the store's own checksum with the capability ``checksum``, and hashes a stream of
    the body when the store keeps none. A writer's metadata is never trusted.
    """
    if driver.supports("checksum") and isinstance(driver, ChecksumStorageDriver):
        if driver.head(key) is None:
            return None
        stored = driver.checksum(key)
        if stored is not None:
            return stored
    body = open_stream(driver, key)
    if body is None:
        return None
    digest = hashlib.sha256()
    with body:
        for chunk in body:
            digest.update(chunk)
    return digest.hexdigest()


def check_part_number(number: int) -> int:
    """Raise ``storage.multipart.part`` for a part number outside 1 to 10000."""
    if not 1 <= number <= MAX_PARTS:
        raise LaunchwrightError(
            "storage.multipart.part",
            f"A part number must be 1 to {MAX_PARTS}, it is {number}",
            context={"number": number},
        )
    return number


def check_sha256(sha256: str) -> str:
    """Raise ``storage.checksum.invalid`` for a value that is not 64 hex characters."""
    if len(sha256) != 64 or any(c not in "0123456789abcdefABCDEF" for c in sha256):
        raise LaunchwrightError("storage.checksum.invalid", "A SHA-256 must be 64 hex characters")
    return sha256.lower()


def multipart_error(code: str, key: str, upload_id: str) -> LaunchwrightError:
    """The error ``storage.multipart.empty`` or ``storage.multipart.unknown``."""
    reason = "has no part" if code == "storage.multipart.empty" else "is unknown"
    return LaunchwrightError(
        code,
        f"The multipart upload of '{key}' {reason}",
        context={"key": key, "uploadId": upload_id},
    )


def open_stream(
    driver: StorageDriver, key: str, *, chunk_size: int | None = None
) -> ObjectStream | None:
    """The body of ``key`` as chunks: ``get_stream`` of a driver with ``stream``, else the bytes
    of ``get`` as one chunk (that driver holds the whole object in memory)."""
    if driver.supports("stream") and isinstance(driver, StreamingStorageDriver):
        return driver.get_stream(key, chunk_size=chunk_size)
    data = driver.get(key)
    if data is None:
        return None
    return ObjectStream(iter((data,)), lambda: None)


def not_found(key: str, driver: str) -> LaunchwrightError:
    """The error ``storage.not_found``."""
    return LaunchwrightError(
        "storage.not_found",
        f"No object '{key}' in storage driver '{driver}'",
        context={"key": key, "driver": driver},
    )


def missing_capability(driver: str, capability: str) -> LaunchwrightError:
    """The error ``storage.capability.missing``."""
    return LaunchwrightError(
        "storage.capability.missing",
        f"Storage driver '{driver}' lacks the capability '{capability}'",
        context={"driver": driver, "capability": capability},
    )


def body_bytes(body: StorageBody) -> bytes:
    """The bytes of a body."""
    if isinstance(body, str):
        return body.encode("utf-8")
    if isinstance(body, bytes | bytearray | memoryview):
        return bytes(body)
    data = body.read()
    if not isinstance(data, bytes):
        raise LaunchwrightError("storage.body.invalid", "A file body must be opened in binary mode")
    return data
