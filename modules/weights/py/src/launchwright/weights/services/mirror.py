"""The mirror: a copy of each blob in object storage, read and written by ``StorageManager``."""

from __future__ import annotations

from pathlib import Path

from launchwright.kernel import LaunchwrightError
from launchwright.storage import ObjectStream, StorageDriver, StorageManager, open_stream

from .lock import LockedFile


class Mirror:
    """Blobs at ``<prefix>/sha256/<hex>`` in one storage driver."""

    def __init__(
        self,
        storage: StorageManager,
        *,
        driver: str | None = None,
        prefix: str = "weights",
        write_back: bool = True,
        presign: bool = False,
        presign_seconds: int = 3600,
        chunk_size: int = 1 << 20,
    ) -> None:
        self.storage = storage
        self.driver_name = driver
        self.prefix = prefix.rstrip("/")
        self.write_back = write_back
        self.presign = presign
        self.presign_seconds = presign_seconds
        self.chunk_size = chunk_size

    @property
    def driver(self) -> StorageDriver:
        return self.storage.driver(self.driver_name)

    @property
    def name(self) -> str:
        return f"mirror:{self.driver.name}"

    def key(self, sha256: str) -> str:
        return f"{self.prefix}/sha256/{sha256}"

    def holds(self, file: LockedFile) -> bool:
        """True when the mirror has an object of the locked size at the key of the blob."""
        info = self.driver.head(self.key(file.sha256))
        return info is not None and info.size == file.size

    def url(self, file: LockedFile) -> str | None:
        """A presigned GET for the blob, or None when the mirror does not hold it."""
        if not self.holds(file):
            return None
        driver = self.driver
        if not driver.supports("presign"):
            raise LaunchwrightError(
                "weights.mirror.presign",
                f"storage driver '{driver.name}' cannot presign; set weights.mirror.presign false",
                context={"driver": driver.name},
            )
        return driver.presign(self.key(file.sha256), method="GET", expires_in=self.presign_seconds)

    def read(self, file: LockedFile) -> ObjectStream | None:
        """The blob in chunks of ``chunk_size``, or None when the mirror does not hold it. A driver
        with the storage capability ``stream`` (``local``, ``s3``) never holds the whole blob."""
        return open_stream(self.driver, self.key(file.sha256), chunk_size=self.chunk_size)

    def put(self, file: LockedFile, blob: Path) -> None:
        """Write a verified blob to the mirror. The sha256 goes in the object metadata."""
        with blob.open("rb") as body:
            self.driver.put(
                self.key(file.sha256),
                body,
                content_type="application/octet-stream",
                metadata={"sha256": file.sha256},
            )
