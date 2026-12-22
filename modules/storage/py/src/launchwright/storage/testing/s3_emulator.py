"""An in-memory S3 bucket behind a boto3 client, for tests.

It answers in the ``before-call`` event, the hook that ``botocore.stub.Stubber`` uses, so no
request leaves the process. Unlike ``Stubber`` it keeps state, so a contract suite can put an
object and read it back.
"""

from __future__ import annotations

import base64
import hashlib
import io
import itertools
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import TYPE_CHECKING, Any, cast

from botocore.awsrequest import AWSResponse, HTTPHeaders
from botocore.response import StreamingBody
from launchwright.storage.drivers.storage.contract import MIN_PART_SIZE

if TYPE_CHECKING:
    from mypy_boto3_s3 import S3Client

_NOW = datetime(2026, 1, 2, 3, 4, 5, tzinfo=UTC)

type Reply = tuple[AWSResponse, dict[str, Any]]


@dataclass
class _Object:
    data: bytes
    content_type: str | None = None
    metadata: dict[str, str] = field(default_factory=dict)
    #: The full-object SHA-256 (base64) that a checked PUT gave, or "composite" for an object of
    #: a multipart upload.
    checksum: str | None = None


@dataclass
class _Upload:
    key: str
    content_type: str | None
    metadata: dict[str, str]
    parts: dict[int, bytes] = field(default_factory=dict)


def _read(body: Any) -> bytes:
    if isinstance(body, bytes | bytearray):
        return bytes(body)
    if isinstance(body, str):
        return body.encode()
    data = body.read()
    return data if isinstance(data, bytes) else str(data).encode()


def _ok(parsed: dict[str, Any], status: int = 200) -> Reply:
    parsed["ResponseMetadata"] = {"HTTPStatusCode": status, "HTTPHeaders": {}}
    return AWSResponse("", status, HTTPHeaders(), None), parsed


def _error(code: str, status: int) -> Reply:
    parsed = {
        "Error": {"Code": code, "Message": code},
        "ResponseMetadata": {"HTTPStatusCode": status, "HTTPHeaders": {}},
    }
    return AWSResponse("", status, HTTPHeaders(), None), parsed


class S3Emulator:
    """Serves one bucket from memory. ``page_size`` forces ListObjectsV2 pages."""

    def __init__(self, client: S3Client, *, page_size: int = 1000) -> None:
        self.objects: dict[str, _Object] = {}
        self.uploads: dict[str, _Upload] = {}
        self._upload_numbers = itertools.count(1)
        self.calls: list[tuple[str, dict[str, Any]]] = []
        self.page_size = page_size
        client.meta.events.register_first("before-parameter-build.s3.*", self._capture)
        # The stubs type a handler as returning None; a before-call handler returns the reply.
        respond = cast("Callable[..., None]", self._respond)
        client.meta.events.register("before-call.s3.*", respond)

    def _capture(self, params: dict[str, Any], context: dict[str, Any], **_: Any) -> None:
        context["lw_params"] = dict(params)

    def _respond(self, model: Any, context: dict[str, Any], **_: Any) -> Reply | None:
        if context.get("is_presign_request"):
            return None
        params: dict[str, Any] = context.get("lw_params", {})
        op = str(model.name)
        self.calls.append((op, params))
        handler = getattr(self, f"_op_{op}", None)
        if handler is None:
            return _error("NotImplemented", 501)
        reply: Reply = handler(params)
        return reply

    def _op_PutObject(self, p: dict[str, Any]) -> Reply:
        data = _read(p["Body"])
        actual = base64.b64encode(hashlib.sha256(data).digest()).decode()
        given = p.get("ChecksumSHA256")
        if given is not None and given != actual:
            return _error("BadDigest", 400)
        checked = given is not None or p.get("ChecksumAlgorithm") == "SHA256"
        self.objects[p["Key"]] = _Object(
            data,
            p.get("ContentType"),
            dict(p.get("Metadata") or {}),
            actual if checked else None,
        )
        return _ok({"ETag": '"etag"'})

    def _op_CreateMultipartUpload(self, p: dict[str, Any]) -> Reply:
        upload_id = f"upload-{next(self._upload_numbers)}"
        self.uploads[upload_id] = _Upload(
            p["Key"], p.get("ContentType"), dict(p.get("Metadata") or {})
        )
        return _ok({"UploadId": upload_id, "Key": p["Key"]})

    def _op_UploadPart(self, p: dict[str, Any]) -> Reply:
        upload = self.uploads.get(p["UploadId"])
        if upload is None:
            return _error("NoSuchUpload", 404)
        upload.parts[int(p["PartNumber"])] = _read(p["Body"])
        return _ok({"ETag": f'"part-{p["PartNumber"]}"'})

    def _op_ListParts(self, p: dict[str, Any]) -> Reply:
        upload = self.uploads.get(p["UploadId"])
        if upload is None:
            return _error("NoSuchUpload", 404)
        after = int(p.get("PartNumberMarker") or 0)
        numbers = sorted(n for n in upload.parts if n > after)
        page = numbers[: self.page_size]
        parsed: dict[str, Any] = {
            "Parts": [{"PartNumber": n, "ETag": f'"part-{n}"'} for n in page],
            "IsTruncated": len(numbers) > self.page_size,
        }
        if parsed["IsTruncated"]:
            parsed["NextPartNumberMarker"] = page[-1]
        return _ok(parsed)

    def _op_CompleteMultipartUpload(self, p: dict[str, Any]) -> Reply:
        upload = self.uploads.get(p["UploadId"])
        if upload is None:
            return _error("NoSuchUpload", 404)
        numbers = [int(part["PartNumber"]) for part in p["MultipartUpload"]["Parts"]]
        # As in S3, every part but the last needs MIN_PART_SIZE, and a refused upload stays open.
        if any(len(upload.parts[n]) < MIN_PART_SIZE for n in numbers[:-1]):
            return _error("EntityTooSmall", 400)
        del self.uploads[p["UploadId"]]
        data = b"".join(upload.parts[n] for n in numbers)
        self.objects[upload.key] = _Object(data, upload.content_type, upload.metadata, "composite")
        return _ok({"ETag": '"etag-multipart"'})

    def _op_AbortMultipartUpload(self, p: dict[str, Any]) -> Reply:
        if self.uploads.pop(p["UploadId"], None) is None:
            return _error("NoSuchUpload", 404)
        return _ok({}, 204)

    def _op_GetObject(self, p: dict[str, Any]) -> Reply:
        found = self.objects.get(p["Key"])
        if found is None:
            return _error("NoSuchKey", 404)
        body = StreamingBody(io.BytesIO(found.data), len(found.data))
        return _ok({"Body": body, "ContentLength": len(found.data)})

    def _op_HeadObject(self, p: dict[str, Any]) -> Reply:
        found = self.objects.get(p["Key"])
        if found is None:
            return _error("404", 404)
        parsed: dict[str, Any] = {
            "ContentLength": len(found.data),
            "ETag": '"etag"',
            "LastModified": _NOW,
            "Metadata": dict(found.metadata),
        }
        if found.content_type is not None:
            parsed["ContentType"] = found.content_type
        if p.get("ChecksumMode") == "ENABLED" and found.checksum is not None:
            composite = found.checksum == "composite"
            parsed["ChecksumSHA256"] = (
                base64.b64encode(hashlib.sha256(b"parts").digest()).decode()
                if composite
                else found.checksum
            )
            parsed["ChecksumType"] = "COMPOSITE" if composite else "FULL_OBJECT"
        return _ok(parsed)

    def _op_DeleteObject(self, p: dict[str, Any]) -> Reply:
        self.objects.pop(p["Key"], None)
        return _ok({}, 204)

    def _op_DeleteObjects(self, p: dict[str, Any]) -> Reply:
        for item in p["Delete"]["Objects"]:
            self.objects.pop(item["Key"], None)
        return _ok({})

    def _op_CopyObject(self, p: dict[str, Any]) -> Reply:
        source = p["CopySource"]
        key = source["Key"] if isinstance(source, dict) else str(source).split("/", 1)[1]
        found = self.objects.get(key)
        if found is None:
            return _error("NoSuchKey", 404)
        # As in S3, the copy keeps the source checksum unless the request names an algorithm.
        checksum = found.checksum
        if p.get("ChecksumAlgorithm") == "SHA256":
            checksum = base64.b64encode(hashlib.sha256(found.data).digest()).decode()
        content_type, metadata = found.content_type, dict(found.metadata)
        if p.get("MetadataDirective") == "REPLACE":
            content_type, metadata = p.get("ContentType"), dict(p.get("Metadata") or {})
        self.objects[p["Key"]] = _Object(found.data, content_type, metadata, checksum)
        result: dict[str, Any] = {"ETag": '"etag"'}
        if checksum is not None and checksum != "composite":
            result["ChecksumSHA256"] = checksum
        return _ok({"CopyObjectResult": result})

    def _op_ListObjectsV2(self, p: dict[str, Any]) -> Reply:
        token = p.get("ContinuationToken")
        after = base64.b64decode(token).decode() if token else ""
        prefix = p.get("Prefix", "")
        keys = sorted(k for k in self.objects if k.startswith(prefix) and k > after)
        page = keys[: self.page_size]
        more = len(keys) > self.page_size
        parsed: dict[str, Any] = {
            "Contents": [
                {
                    "Key": k,
                    "Size": len(self.objects[k].data),
                    "ETag": '"etag"',
                    "LastModified": _NOW,
                }
                for k in page
            ],
            "IsTruncated": more,
            "KeyCount": len(page),
        }
        if more:
            parsed["NextContinuationToken"] = base64.b64encode(page[-1].encode()).decode()
        return _ok(parsed)
