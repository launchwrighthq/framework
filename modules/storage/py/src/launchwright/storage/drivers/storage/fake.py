"""The ``fake`` storage driver: an in-memory store for tests."""

from __future__ import annotations

import base64
import hashlib
import itertools
from collections.abc import Callable, Iterator, Mapping
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Literal
from urllib.parse import quote

from launchwright.kernel import BaseDriver, SystemClock
from launchwright.storage.services.keys import assert_expires_in, assert_key, assert_prefix

from .contract import (
    STORAGE_SPEC_VERSION,
    CheckedPut,
    ObjectInfo,
    StorageBody,
    body_bytes,
    check_part_number,
    check_sha256,
    multipart_error,
    not_found,
)


@dataclass
class _Object:
    data: bytes
    content_type: str | None
    metadata: dict[str, str]
    last_modified: datetime


@dataclass
class _Upload:
    key: str
    content_type: str | None
    metadata: dict[str, str]
    parts: dict[int, bytes] = field(default_factory=dict)


class FakeStorageDriver(BaseDriver):
    """An in-memory store with every capability. ``presign`` gives a fake-storage.invalid URL."""

    def __init__(
        self, cfg: Mapping[str, Any] | None = None, *, clock: Callable[[], datetime] | None = None
    ) -> None:
        super().__init__(
            "fake", STORAGE_SPEC_VERSION, ["presign", "multipart", "copyServerSide", "checksum"]
        )
        self.objects: dict[str, _Object] = {}
        self.uploads: dict[str, _Upload] = {}
        self._upload_numbers = itertools.count(1)
        self._clock = clock or SystemClock().now

    def put(
        self,
        key: str,
        body: StorageBody,
        *,
        content_type: str | None = None,
        cache_control: str | None = None,
        metadata: Mapping[str, str] | None = None,
        provider_options: Mapping[str, Mapping[str, Any]] | None = None,
    ) -> None:
        assert_key(key)
        self.objects[key] = _Object(
            body_bytes(body), content_type, dict(metadata or {}), self._clock()
        )

    def get(self, key: str) -> bytes | None:
        found = self.objects.get(assert_key(key))
        return None if found is None else found.data

    def head(self, key: str) -> ObjectInfo | None:
        found = self.objects.get(assert_key(key))
        return None if found is None else self._info(key, found)

    def delete(self, key: str) -> None:
        self.objects.pop(assert_key(key), None)

    def delete_prefix(self, prefix: str) -> int:
        assert_prefix(prefix, non_empty=True)
        doomed = [k for k in self.objects if k.startswith(prefix)]
        for key in doomed:
            del self.objects[key]
        return len(doomed)

    def copy(
        self,
        source: str,
        target: str,
        *,
        metadata: Mapping[str, str] | None = None,
        checksum: bool = True,
        content_type: str | None = None,
    ) -> None:
        found = self.objects.get(assert_key(source))
        assert_key(target)
        if found is None:
            raise not_found(source, self.name)
        kept = found.metadata if metadata is None else metadata
        kind = found.content_type if content_type is None else content_type
        self.objects[target] = _Object(found.data, kind, dict(kept), self._clock())

    def list(self, prefix: str) -> Iterator[ObjectInfo]:
        assert_prefix(prefix)
        for key in sorted(self.objects):
            if key.startswith(prefix):
                yield self._info(key, self.objects[key])

    def presign(
        self,
        key: str,
        *,
        method: Literal["GET", "PUT"],
        expires_in: int,
        content_type: str | None = None,
    ) -> str:
        assert_key(key)
        assert_expires_in(expires_in)
        expires = int(self._clock().timestamp()) + expires_in
        params = []
        if method == "PUT" and content_type is not None:
            params.append(f"X-Fake-Content-Type={quote(content_type, safe='')}")
        params += [f"X-Fake-Expires={expires}", f"X-Fake-Method={method}"]
        return f"https://fake-storage.invalid/{key}?{'&'.join(params)}"

    def create_multipart(
        self,
        key: str,
        *,
        content_type: str | None = None,
        metadata: Mapping[str, str] | None = None,
    ) -> str:
        assert_key(key)
        upload_id = f"upload-{next(self._upload_numbers)}"
        self.uploads[upload_id] = _Upload(key, content_type, dict(metadata or {}))
        return upload_id

    def presign_part(self, key: str, upload_id: str, number: int, *, expires_in: int) -> str:
        assert_key(key)
        assert_expires_in(expires_in)
        expires = int(self._clock().timestamp()) + expires_in
        part = check_part_number(number)
        return (
            f"https://fake-storage.invalid/{key}?X-Fake-Expires={expires}"
            f"&X-Fake-Method=PUT&partNumber={part}&uploadId={quote(upload_id, safe='')}"
        )

    def upload_part(self, key: str, upload_id: str, number: int, body: bytes) -> None:
        part = check_part_number(number)
        self._upload(key, upload_id).parts[part] = bytes(body)

    def complete_multipart(self, key: str, upload_id: str) -> None:
        upload = self._upload(key, upload_id)
        if not upload.parts:
            raise multipart_error("storage.multipart.empty", key, upload_id)
        del self.uploads[upload_id]
        data = b"".join(upload.parts[n] for n in sorted(upload.parts))
        self.objects[key] = _Object(data, upload.content_type, upload.metadata, self._clock())

    def abort_multipart(self, key: str, upload_id: str) -> None:
        assert_key(key)
        self.uploads.pop(upload_id, None)

    def presign_checked(
        self, key: str, *, sha256: str, expires_in: int, content_type: str | None = None
    ) -> CheckedPut:
        digest = check_sha256(sha256)
        url = self.presign(key, method="PUT", expires_in=expires_in, content_type=content_type)
        encoded = base64.b64encode(bytes.fromhex(digest)).decode("ascii")
        headers = {"x-amz-checksum-sha256": encoded}
        if content_type is not None:
            headers["content-type"] = content_type
        return CheckedPut(f"{url}&X-Fake-Sha256={digest}", headers)

    def checksum(self, key: str) -> str | None:
        found = self.objects.get(assert_key(key))
        if found is None:
            raise not_found(key, self.name)
        return hashlib.sha256(found.data).hexdigest()

    def _upload(self, key: str, upload_id: str) -> _Upload:
        assert_key(key)
        upload = self.uploads.get(upload_id)
        if upload is None or upload.key != key:
            raise multipart_error("storage.multipart.unknown", key, upload_id)
        return upload

    def _info(self, key: str, found: _Object) -> ObjectInfo:
        return ObjectInfo(
            key=key,
            size=len(found.data),
            content_type=found.content_type,
            last_modified=found.last_modified,
            metadata=dict(found.metadata),
        )
