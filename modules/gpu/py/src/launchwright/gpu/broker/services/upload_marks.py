"""The open multipart uploads of weight write-back, kept as marks in the store.

A mark ``<prefix>/uploads/<host>/<sha256>.json`` holds the staging key and the upload id. It lives
in the store, so every broker replica sees it. A grant writes it, and a commit or an abort removes
it. A host that dies leaves its mark behind: each new grant aborts every mark older than
``stale_seconds``, so the store drops the parts of the dead upload.
"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta

from launchwright.storage import MultipartStorageDriver
from pydantic import BaseModel, ConfigDict, ValidationError

log = logging.getLogger("launchwright.gpu.broker")

JSON = "application/json"


class UploadMark(BaseModel):
    model_config = ConfigDict(extra="forbid")

    key: str
    upload_id: str


class UploadMarks:
    """Marks of open uploads in ``driver`` under ``<prefix>/uploads/``."""

    def __init__(self, driver: MultipartStorageDriver, prefix: str) -> None:
        self.driver = driver
        self.folder = f"{prefix}/uploads/"

    def mark_key(self, host_id: str, sha256: str) -> str:
        return f"{self.folder}{host_id}/{sha256}.json"

    def get(self, host_id: str, sha256: str) -> UploadMark | None:
        return self._read(self.mark_key(host_id, sha256))

    def put(self, host_id: str, sha256: str, mark: UploadMark) -> None:
        """Write the mark again on each grant, so a long upload never looks stale."""
        self.driver.put(self.mark_key(host_id, sha256), mark.model_dump_json(), content_type=JSON)

    def drop(self, host_id: str, sha256: str) -> None:
        """Remove the mark of an upload that completed."""
        self.driver.delete(self.mark_key(host_id, sha256))

    def abort(self, host_id: str, sha256: str) -> None:
        """Abort the open upload of the host for the blob, when it has one."""
        key = self.mark_key(host_id, sha256)
        mark = self._read(key)
        if mark is not None:
            self.driver.abort_multipart(mark.key, mark.upload_id)
        self.driver.delete(key)

    def sweep(self, now: datetime, stale_seconds: int) -> int:
        """Abort each upload whose mark is older than ``stale_seconds``. Return the count."""
        cutoff = now - timedelta(seconds=stale_seconds)
        swept = 0
        for info in list(self.driver.list(self.folder)):
            if info.last_modified is None or info.last_modified >= cutoff:
                continue
            mark = self._read(info.key)
            if mark is not None:
                self.driver.abort_multipart(mark.key, mark.upload_id)
            self.driver.delete(info.key)
            swept += 1
        if swept:
            log.warning("aborted stale weight uploads", extra={"count": swept})
        return swept

    def _read(self, key: str) -> UploadMark | None:
        body = self.driver.get(key)
        if body is None:
            return None
        try:
            return UploadMark.model_validate_json(body)
        except ValidationError:
            log.warning("weight upload mark is broken; deleted", extra={"mark": key})
            self.driver.delete(key)
            return None
