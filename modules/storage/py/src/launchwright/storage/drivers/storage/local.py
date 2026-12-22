"""The ``local`` storage driver: objects as files under a root folder.

The layout and the presigned URLs equal those of the TS driver, so both sides can share a root.
"""

from __future__ import annotations

import errno
import hashlib
import hmac
import json
import os
import shutil
import uuid
from collections.abc import Callable, Iterator, Mapping
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal
from urllib.parse import parse_qs, quote, urlsplit

from launchwright.kernel import BaseDriver, LaunchwrightError, SystemClock, safe_equal
from launchwright.storage.services.keys import assert_expires_in, assert_key, assert_prefix
from pydantic import BaseModel, ConfigDict, Field

from .contract import (
    STORAGE_SPEC_VERSION,
    STREAM_CHUNK,
    ObjectInfo,
    ObjectStream,
    StorageBody,
    body_bytes,
    missing_capability,
    not_found,
)

META_DIR = ".lw-meta"
TMP_DIR = ".lw-tmp"
RESERVED = frozenset({META_DIR, TMP_DIR})
"""Folders under the root that hold no objects. A key that starts with one is not valid."""

PARAM_CONTENT_TYPE = "X-Lw-Content-Type"
PARAM_EXPIRES = "X-Lw-Expires"
PARAM_METHOD = "X-Lw-Method"
PARAM_SIGNATURE = "X-Lw-Signature"

# The characters that JavaScript encodeURIComponent keeps.
_URI_SAFE = "!~*'()"


class LocalConfig(BaseModel):
    """Config of the ``local`` driver. The keys are those of the TS config."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    root: str = Field(default=".lw/storage", min_length=1)
    base_url: str | None = Field(default=None, alias="baseUrl")
    signing_key: str | None = Field(default=None, alias="signingKey", min_length=32)
    stream_chunk_bytes: int = Field(default=STREAM_CHUNK, alias="streamChunkBytes", gt=0)
    """The chunk size of ``get_stream`` when the caller gives none."""


@dataclass(frozen=True)
class LocalGrant:
    """What a valid local presigned URL allows."""

    key: str
    method: Literal["GET", "PUT"]
    expires_at: datetime
    content_type: str | None = None


def local_signature(
    secret: str, method: str, key: str, expires: int, content_type: str | None = None
) -> str:
    """The HMAC-SHA256 of one grant, in hex. The TS driver signs the same string."""
    message = f"{method}\n{key}\n{expires}\n{content_type or ''}"
    return hmac.new(secret.encode(), message.encode(), hashlib.sha256).hexdigest()


def local_presigned_url(
    base_url: str,
    secret: str,
    key: str,
    method: Literal["GET", "PUT"],
    expires: int,
    content_type: str | None = None,
) -> str:
    """Build a local presigned URL. The query parameters are in name order."""
    params: list[tuple[str, str]] = []
    if content_type is not None:
        params.append((PARAM_CONTENT_TYPE, content_type))
    params.append((PARAM_EXPIRES, str(expires)))
    params.append((PARAM_METHOD, method))
    params.append((PARAM_SIGNATURE, local_signature(secret, method, key, expires, content_type)))
    query = "&".join(f"{k}={quote(v, safe=_URI_SAFE)}" for k, v in params)
    return f"{base_url.rstrip('/')}/{key}?{query}"


def verify_local_signature(
    url: str,
    key: str,
    *,
    secret: str,
    method: Literal["GET", "PUT"] | None = None,
    now: datetime | None = None,
) -> LocalGrant | None:
    """Check a local presigned URL for the object ``key``.

    Return the grant, or None when the URL is for another key, has expired, has another method
    than ``method``, or has a bad signature.
    """
    parts = urlsplit(url)
    query = {k: v[0] for k, v in parse_qs(parts.query, keep_blank_values=True).items()}
    found = query.get(PARAM_METHOD)
    expires_text = query.get(PARAM_EXPIRES, "")
    signature = query.get(PARAM_SIGNATURE)
    content_type = query.get(PARAM_CONTENT_TYPE)
    if found not in ("GET", "PUT") or (method is not None and method != found):
        return None
    if not expires_text.isascii() or not expires_text.isdigit() or len(expires_text) > 12:
        return None
    if signature is None or not parts.path.endswith(f"/{key}"):
        return None
    expires = int(expires_text)
    current = int((now or SystemClock().now()).timestamp())
    if current > expires:
        return None
    if not safe_equal(signature, local_signature(secret, found, key, expires, content_type)):
        return None
    verified: Literal["GET", "PUT"] = "GET" if found == "GET" else "PUT"
    return LocalGrant(key, verified, datetime.fromtimestamp(expires, UTC), content_type)


def _object_key(key: str) -> str:
    """``assert_key``, and refuse a key in a folder of the driver."""
    assert_key(key)
    first = key.split("/", 1)[0]
    if first in RESERVED:
        raise LaunchwrightError(
            "storage.key.invalid",
            f"'{key}' is in the folder {first} of the local driver",
            context={"key": key},
        )
    return key


FOLDER_ATTEMPTS = 5
"""Tries of a write whose folder a delete by prefix of another caller removes at the same time."""


def _in_folder(file: Path, write: Callable[[], object]) -> None:
    """Make the folder of ``file`` and run ``write``. Run both again when the folder went away
    between them. ``mkdir`` raises ``FileExistsError`` for a folder that goes away in its check."""
    for attempt in range(1, FOLDER_ATTEMPTS + 1):
        try:
            file.parent.mkdir(parents=True, exist_ok=True)
            write()
            return
        except (FileNotFoundError, FileExistsError):
            if attempt == FOLDER_ATTEMPTS:
                raise


def _io_error(op: str, key: str, cause: OSError) -> LaunchwrightError:
    error = LaunchwrightError(
        "storage.local.io", f"Local storage cannot {op} '{key}'", context={"key": key}
    )
    error.__cause__ = cause
    return error


class LocalStorageDriver(BaseDriver):
    """Objects as files under ``root``. Metadata sits in ``<root>/.lw-meta/<key>.json``."""

    def __init__(
        self, cfg: Mapping[str, Any], *, clock: Callable[[], datetime] | None = None
    ) -> None:
        config = LocalConfig.model_validate(dict(cfg))
        if config.base_url is not None and config.signing_key is None:
            raise KeyError("signingKey")
        if config.signing_key is not None and config.base_url is None:
            raise KeyError("baseUrl")
        caps = ["copyServerSide", "stream", *(["presign"] if config.base_url is not None else [])]
        super().__init__("local", STORAGE_SPEC_VERSION, caps)
        self.config = config
        self.root = Path(config.root).resolve()
        self._clock = clock or SystemClock().now

    def path(self, key: str) -> Path:
        """The file of a key."""
        return self.root.joinpath(*_object_key(key).split("/"))

    def _meta_path(self, key: str) -> Path:
        parts = key.split("/")
        return self.root.joinpath(META_DIR, *parts[:-1], f"{parts[-1]}.json")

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
        target = self.path(key)
        tmp = self.root / TMP_DIR / uuid.uuid4().hex
        try:
            tmp.parent.mkdir(parents=True, exist_ok=True)
            if isinstance(body, str | bytes | bytearray | memoryview):
                tmp.write_bytes(body_bytes(body))
            else:
                with tmp.open("wb") as out:
                    shutil.copyfileobj(body, out)
            _in_folder(target, lambda: os.replace(tmp, target))
            meta: dict[str, Any] = {}
            if content_type is not None:
                meta["contentType"] = content_type
            if cache_control is not None:
                meta["cacheControl"] = cache_control
            if metadata is not None:
                meta["metadata"] = dict(metadata)
            self._write_meta(key, meta)
        except OSError as e:
            tmp.unlink(missing_ok=True)
            raise _io_error("write", key, e) from e

    def get(self, key: str) -> bytes | None:
        file = self.path(key)
        try:
            return file.read_bytes() if file.is_file() else None
        except FileNotFoundError:
            return None
        except OSError as e:
            raise _io_error("read", key, e) from e

    def get_stream(self, key: str, *, chunk_size: int | None = None) -> ObjectStream | None:
        """The file in chunks of ``chunk_size`` bytes (default ``streamChunkBytes``). The file is
        open until the stream closes."""
        size = self.config.stream_chunk_bytes if chunk_size is None else chunk_size
        file = self.path(key)
        try:
            handle = file.open("rb") if file.is_file() else None
        except FileNotFoundError:
            return None
        except OSError as e:
            raise _io_error("read", key, e) from e
        if handle is None:
            return None

        def chunks() -> Iterator[bytes]:
            try:
                while chunk := handle.read(size):
                    yield chunk
            except OSError as e:
                raise _io_error("read", key, e) from e

        return ObjectStream(chunks(), handle.close)

    def head(self, key: str) -> ObjectInfo | None:
        file = self.path(key)
        try:
            if not file.is_file():
                return None
            stat = file.stat()
            meta = self._read_meta(key)
        except FileNotFoundError:
            return None
        except OSError as e:
            raise _io_error("read", key, e) from e
        return ObjectInfo(
            key=key,
            size=stat.st_size,
            content_type=meta.get("contentType"),
            etag=f"{stat.st_mtime_ns:x}-{stat.st_size:x}",
            last_modified=datetime.fromtimestamp(stat.st_mtime, UTC),
            metadata=dict(meta.get("metadata") or {}),
        )

    def delete(self, key: str) -> None:
        file = self.path(key)
        try:
            file.unlink(missing_ok=True)
            self._meta_path(key).unlink(missing_ok=True)
        except OSError as e:
            raise _io_error("delete", key, e) from e

    def delete_prefix(self, prefix: str) -> int:
        assert_prefix(prefix, non_empty=True)
        keys = [item.key for item in self.list(prefix)]
        for key in keys:
            self.delete(key)
        self._prune({f.parent for key in keys for f in (self.path(key), self._meta_path(key))})
        return len(keys)

    def _prune(self, folders: set[Path]) -> None:
        """Remove each folder of ``folders`` that is empty, and its parents, up to the root."""
        for start in folders:
            folder = start
            while folder != self.root:
                try:
                    folder.rmdir()
                except FileNotFoundError:
                    pass  # Another caller removed it. Its parent can be empty too.
                except OSError as e:
                    if e.errno in (errno.ENOTEMPTY, errno.EEXIST):
                        break
                    raise _io_error("remove the folder", str(folder), e) from e
                folder = folder.parent

    def copy(
        self,
        source: str,
        target: str,
        *,
        metadata: Mapping[str, str] | None = None,
        checksum: bool = True,
        content_type: str | None = None,
    ) -> None:
        src = self.path(source)
        dst = self.path(target)
        tmp = self.root / TMP_DIR / uuid.uuid4().hex
        try:
            meta = self._read_meta(source)
            if metadata is not None:
                meta = {**meta, "metadata": dict(metadata)}
            if content_type is not None:
                meta = {**meta, "contentType": content_type}
            if not src.is_file():
                raise not_found(source, self.name)
            tmp.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(src, tmp)
            _in_folder(dst, lambda: os.replace(tmp, dst))
            self._write_meta(target, meta)
        except FileNotFoundError as e:
            tmp.unlink(missing_ok=True)
            raise not_found(source, self.name) from e
        except OSError as e:
            tmp.unlink(missing_ok=True)
            raise _io_error("copy", source, e) from e

    def list(self, prefix: str) -> Iterator[ObjectInfo]:
        assert_prefix(prefix)
        start = prefix[: prefix.rfind("/") + 1]
        if start.split("/", 1)[0] in RESERVED:
            return
        folder = self.root.joinpath(*start.rstrip("/").split("/")) if start else self.root
        yield from self._walk(folder, start, prefix)

    def _walk(self, folder: Path, key_dir: str, prefix: str) -> Iterator[ObjectInfo]:
        try:
            entries = sorted(os.scandir(folder), key=lambda e: e.name)
        except FileNotFoundError:
            return
        except OSError as e:
            raise _io_error("list", key_dir, e) from e
        for entry in entries:
            if key_dir == "" and entry.name in RESERVED:
                continue
            key = f"{key_dir}{entry.name}"
            if entry.is_dir():
                if f"{key}/".startswith(prefix) or prefix.startswith(f"{key}/"):
                    yield from self._walk(Path(entry.path), f"{key}/", prefix)
            elif entry.is_file() and key.startswith(prefix):
                info = self.head(key)
                if info is not None:
                    yield info

    def presign(
        self,
        key: str,
        *,
        method: Literal["GET", "PUT"],
        expires_in: int,
        content_type: str | None = None,
    ) -> str:
        _object_key(key)
        assert_expires_in(expires_in)
        base_url, secret = self.config.base_url, self.config.signing_key
        if base_url is None or secret is None:
            raise missing_capability(self.name, "presign")
        expires = int(self._clock().timestamp()) + expires_in
        signed_type = content_type if method == "PUT" else None
        return local_presigned_url(base_url, secret, key, method, expires, signed_type)

    def verify(
        self,
        url: str,
        key: str,
        *,
        method: Literal["GET", "PUT"] | None = None,
        now: datetime | None = None,
    ) -> LocalGrant | None:
        """Check a URL that ``presign`` of this driver made. See ``verify_local_signature``."""
        if self.config.signing_key is None:
            raise missing_capability(self.name, "presign")
        return verify_local_signature(
            url, key, secret=self.config.signing_key, method=method, now=now
        )

    def _read_meta(self, key: str) -> dict[str, Any]:
        try:
            data: dict[str, Any] = json.loads(self._meta_path(key).read_text("utf-8"))
        except FileNotFoundError:
            return {}
        return data

    def _write_meta(self, key: str, meta: Mapping[str, Any]) -> None:
        file = self._meta_path(key)
        if not meta:
            file.unlink(missing_ok=True)
            return
        tmp = self.root / TMP_DIR / uuid.uuid4().hex
        try:
            tmp.parent.mkdir(parents=True, exist_ok=True)
            tmp.write_text(json.dumps(dict(meta)), "utf-8")
            _in_folder(file, lambda: os.replace(tmp, file))
        finally:
            tmp.unlink(missing_ok=True)
