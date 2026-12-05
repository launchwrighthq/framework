"""The ``s3`` storage driver: AWS S3 and S3-compatible stores through boto3.

``presign`` gives the same URL as the TS driver for the same config, key, time and credentials.
"""

from __future__ import annotations

import base64
import binascii
import re
from collections.abc import Iterator, Mapping
from typing import TYPE_CHECKING, Any, Literal

import boto3
from boto3.s3.transfer import TransferConfig
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError
from launchwright.kernel import BaseDriver, LaunchwrightError
from launchwright.storage.services.keys import assert_expires_in, assert_key, assert_prefix
from pydantic import BaseModel, ConfigDict, Field, field_validator

from .contract import (
    MAX_PARTS,
    MIN_PART_SIZE,
    STORAGE_SPEC_VERSION,
    STREAM_CHUNK,
    CheckedPut,
    ObjectInfo,
    ObjectStream,
    StorageBody,
    body_bytes,
    check_part_number,
    check_sha256,
    multipart_error,
    not_found,
)

if TYPE_CHECKING:
    from mypy_boto3_s3 import S3Client
    from mypy_boto3_s3.type_defs import CompletedPartTypeDef, CopySourceTypeDef

#: The largest source of one CopyObject (S3 limit). A larger source is copied in parts.
COPY_LIMIT = 5 * 1024**3
#: The part size of a copy above ``COPY_LIMIT``. It grows when the parts would pass MAX_PARTS.
COPY_PART_SIZE = 512 * 1024**2


class S3Config(BaseModel):
    """Config of the ``s3`` driver. The keys are those of the TS config."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    bucket: str = Field(min_length=1)
    region: str = Field(default="us-east-1", min_length=1)
    endpoint: str | None = None
    force_path_style: bool = Field(default=False, alias="forcePathStyle")
    credentials: Literal["static", "chain"] = "chain"
    """``chain`` uses the AWS credential chain without keys. ``static`` needs both keys."""
    access_key_id: str | None = Field(default=None, alias="accessKeyId", min_length=1)
    secret_access_key: str | None = Field(default=None, alias="secretAccessKey", min_length=1)
    session_token: str | None = Field(default=None, alias="sessionToken", min_length=1)
    part_size: int = Field(default=8 * 1024 * 1024, alias="partSize", ge=MIN_PART_SIZE)
    timeout_ms: int = Field(default=30_000, alias="timeoutMs", gt=0)
    """The connect timeout and the read timeout of each request, in milliseconds."""
    stream_chunk_bytes: int = Field(default=STREAM_CHUNK, alias="streamChunkBytes", gt=0)
    """The chunk size of ``get_stream`` when the caller gives none."""

    @field_validator("access_key_id", "secret_access_key", mode="before")
    @classmethod
    def _empty_is_unset(cls, value: object) -> object:
        """An empty key, as an empty env key gives, selects the default credential chain."""
        return None if value == "" else value


def s3_client_for(config: S3Config) -> S3Client:
    """The boto3 client of a config.

    Checksums are only sent when an operation needs them, and us-east-1 uses its regional host,
    as the TS client does. So both sides sign the same canonical request.
    """
    style: Literal["path", "virtual"] = "path" if config.force_path_style else "virtual"
    client: S3Client = boto3.client(
        "s3",
        region_name=config.region,
        endpoint_url=config.endpoint,
        aws_access_key_id=config.access_key_id,
        aws_secret_access_key=config.secret_access_key,
        aws_session_token=config.session_token,
        config=Config(
            signature_version="s3v4",
            s3={"addressing_style": style, "us_east_1_regional_endpoint": "regional"},
            request_checksum_calculation="when_required",
            response_checksum_validation="when_required",
            connect_timeout=config.timeout_ms / 1000,
            read_timeout=config.timeout_ms / 1000,
        ),
    )
    return client


def _code(error: ClientError) -> str:
    return str(error.response.get("Error", {}).get("Code", ""))


def _status(error: ClientError) -> int | None:
    status = error.response.get("ResponseMetadata", {}).get("HTTPStatusCode")
    return int(status) if status is not None else None


def _is_not_found(error: ClientError) -> bool:
    return _code(error) in ("NoSuchKey", "NotFound", "404") or _status(error) == 404


def _request_error(op: str, key: str, cause: ClientError | BotoCoreError) -> LaunchwrightError:
    code = _code(cause) if isinstance(cause, ClientError) else type(cause).__name__
    status = _status(cause) if isinstance(cause, ClientError) else None
    error = LaunchwrightError(
        "storage.s3.request",
        f"S3 {op} of '{key}' failed: {code or 'error'}",
        context={"op": op, "key": key, "status": status},
    )
    error.__cause__ = cause
    return error


def _sorted_query(url: str) -> str:
    """Put the query parameters in name order, as the TS presigner does. Values stay as they are."""
    base, _, query = url.partition("?")
    return f"{base}?{'&'.join(sorted(query.split('&'), key=lambda p: p.split('=', 1)[0]))}"


class S3StorageDriver(BaseDriver):
    """AWS S3, R2, Garage, Hetzner and Contabo, chosen by ``endpoint``."""

    def __init__(self, cfg: Mapping[str, Any], *, client: S3Client | None = None) -> None:
        super().__init__(
            "s3",
            STORAGE_SPEC_VERSION,
            ["presign", "multipart", "copyServerSide", "stream", "checksum"],
        )
        config = S3Config.model_validate(dict(cfg))
        missing = "accessKeyId" if config.access_key_id is None else "secretAccessKey"
        if config.credentials == "static" and None in (
            config.access_key_id,
            config.secret_access_key,
        ):
            raise LaunchwrightError(
                "storage.s3.credentials",
                f'credentials "static" needs accessKeyId and secretAccessKey, and {missing} is'
                ' empty. Give both keys, or set credentials "chain" to use the AWS credential'
                " chain.",
                context={"key": missing},
            )
        if (config.access_key_id is None) != (config.secret_access_key is None):
            raise KeyError(missing)
        self.config = config
        self.client = client or s3_client_for(config)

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
        extra: dict[str, Any] = {}
        if content_type is not None:
            extra["ContentType"] = content_type
        if cache_control is not None:
            extra["CacheControl"] = cache_control
        if metadata is not None:
            extra["Metadata"] = dict(metadata)
        extra.update((provider_options or {}).get("s3", {}))
        try:
            if isinstance(body, str | bytes | bytearray | memoryview):
                self.client.put_object(
                    Bucket=self.config.bucket, Key=key, Body=body_bytes(body), **extra
                )
            else:
                transfer = TransferConfig(
                    multipart_threshold=self.config.part_size,
                    multipart_chunksize=self.config.part_size,
                    use_threads=False,
                )
                self.client.upload_fileobj(
                    body, self.config.bucket, key, ExtraArgs=extra, Config=transfer
                )
        except (ClientError, BotoCoreError) as e:
            raise _request_error("PutObject", key, e) from e

    def get(self, key: str) -> bytes | None:
        assert_key(key)
        try:
            out = self.client.get_object(Bucket=self.config.bucket, Key=key)
        except ClientError as e:
            if _is_not_found(e):
                return None
            raise _request_error("GetObject", key, e) from e
        except BotoCoreError as e:
            raise _request_error("GetObject", key, e) from e
        return out["Body"].read()

    def get_stream(self, key: str, *, chunk_size: int | None = None) -> ObjectStream | None:
        """The body of GetObject in chunks as they arrive, of ``chunk_size`` bytes at most (default
        ``streamChunkBytes``). The connection stays open until the stream closes."""
        assert_key(key)
        size = self.config.stream_chunk_bytes if chunk_size is None else chunk_size
        try:
            out = self.client.get_object(Bucket=self.config.bucket, Key=key)
        except ClientError as e:
            if _is_not_found(e):
                return None
            raise _request_error("GetObject", key, e) from e
        except BotoCoreError as e:
            raise _request_error("GetObject", key, e) from e
        body = out["Body"]

        def chunks() -> Iterator[bytes]:
            try:
                yield from body.iter_chunks(size)
            except BotoCoreError as e:
                raise _request_error("GetObject", key, e) from e

        return ObjectStream(chunks(), body.close)

    def head(self, key: str) -> ObjectInfo | None:
        assert_key(key)
        try:
            out = self.client.head_object(Bucket=self.config.bucket, Key=key)
        except ClientError as e:
            if _is_not_found(e):
                return None
            raise _request_error("HeadObject", key, e) from e
        except BotoCoreError as e:
            raise _request_error("HeadObject", key, e) from e
        etag = out.get("ETag")
        return ObjectInfo(
            key=key,
            size=int(out.get("ContentLength", 0)),
            content_type=out.get("ContentType"),
            etag=etag.strip('"') if etag else None,
            last_modified=out.get("LastModified"),
            metadata=dict(out.get("Metadata") or {}),
        )

    def delete(self, key: str) -> None:
        assert_key(key)
        try:
            self.client.delete_object(Bucket=self.config.bucket, Key=key)
        except ClientError as e:
            if _is_not_found(e):
                return
            raise _request_error("DeleteObject", key, e) from e
        except BotoCoreError as e:
            raise _request_error("DeleteObject", key, e) from e

    def _pages(self, prefix: str) -> Iterator[list[dict[str, Any]]]:
        token: str | None = None
        while True:
            args: dict[str, Any] = {"Bucket": self.config.bucket, "Prefix": prefix}
            if token:
                args["ContinuationToken"] = token
            try:
                page = self.client.list_objects_v2(**args)
            except (ClientError, BotoCoreError) as e:
                raise _request_error("ListObjectsV2", prefix, e) from e
            yield [dict(o) for o in page.get("Contents", [])]
            token = page.get("NextContinuationToken") if page.get("IsTruncated") else None
            if not token:
                return

    def delete_prefix(self, prefix: str) -> int:
        assert_prefix(prefix, non_empty=True)
        deleted = 0
        for page in self._pages(prefix):
            keys = [str(o["Key"]) for o in page if "Key" in o]
            if not keys:
                continue
            try:
                out = self.client.delete_objects(
                    Bucket=self.config.bucket,
                    Delete={"Objects": [{"Key": k} for k in keys], "Quiet": True},
                )
            except (ClientError, BotoCoreError) as e:
                raise _request_error("DeleteObjects", prefix, e) from e
            errors = out.get("Errors", [])
            if errors:
                raise LaunchwrightError(
                    "storage.s3.request",
                    f"S3 DeleteObjects under '{prefix}' failed for {len(errors)} keys",
                    context={
                        "prefix": prefix,
                        "keys": [e.get("Key") for e in errors],
                        "codes": [e.get("Code") for e in errors],
                    },
                )
            deleted += len(keys)
        return deleted

    def copy(
        self,
        source: str,
        target: str,
        *,
        metadata: Mapping[str, str] | None = None,
        checksum: bool = True,
        content_type: str | None = None,
    ) -> None:
        """A server-side copy. With ``checksum``, the store computes a SHA-256 of the target, so
        ``checksum`` reads it without the body. ``metadata`` or ``content_type`` replaces that
        header (``MetadataDirective`` ``REPLACE``). The other one and the cache control come from
        the HeadObject of the source. A source above ``COPY_LIMIT`` is copied in parts. Its
        SHA-256 is one per part (``COMPOSITE``), so ``checksum`` gives None and
        ``object_sha256`` hashes the body."""
        assert_key(source)
        assert_key(target)
        copy_source: CopySourceTypeDef = {"Bucket": self.config.bucket, "Key": source}
        try:
            info = self.client.head_object(Bucket=self.config.bucket, Key=source)
            kept = dict(info.get("Metadata") or {}) if metadata is None else dict(metadata)
            target_info: dict[str, Any] = {**info, "Metadata": kept}
            if content_type is not None:
                target_info["ContentType"] = content_type
            if int(info.get("ContentLength", 0)) > COPY_LIMIT:
                self._copy_parts(copy_source, target, target_info, checksum)
                return
            extra: dict[str, Any] = {}
            if metadata is not None or content_type is not None:
                extra = {"MetadataDirective": "REPLACE", "Metadata": kept}
                for name in ("ContentType", "CacheControl"):
                    if target_info.get(name) is not None:
                        extra[name] = target_info[name]
            if checksum:
                extra["ChecksumAlgorithm"] = "SHA256"
            self.client.copy_object(
                Bucket=self.config.bucket, Key=target, CopySource=copy_source, **extra
            )
        except ClientError as e:
            if _is_not_found(e):
                raise not_found(source, self.name) from e
            raise _request_error("CopyObject", source, e) from e
        except BotoCoreError as e:
            raise _request_error("CopyObject", source, e) from e

    def _copy_parts(
        self, source: CopySourceTypeDef, target: str, info: Mapping[str, Any], checksum: bool
    ) -> None:
        """UploadPartCopy in byte ranges. Each part asks for the source ETag of the HeadObject,
        so a source that changes during the copy fails the copy. With ``checksum``, the store
        computes a SHA-256 of each part, and the complete request names each part SHA-256."""
        size = int(info["ContentLength"])
        part = max(COPY_PART_SIZE, -(-size // MAX_PARTS))
        extra: dict[str, Any] = {"Metadata": dict(info.get("Metadata") or {})}
        for name in ("ContentType", "CacheControl"):
            if info.get(name) is not None:
                extra[name] = info[name]
        if checksum:
            extra["ChecksumAlgorithm"] = "SHA256"
        guard: dict[str, Any] = {"CopySourceIfMatch": str(info["ETag"])} if info.get("ETag") else {}
        bucket = self.config.bucket
        upload_id = self.client.create_multipart_upload(Bucket=bucket, Key=target, **extra)[
            "UploadId"
        ]
        parts: list[CompletedPartTypeDef] = []
        try:
            for number, start in enumerate(range(0, size, part), start=1):
                out = self.client.upload_part_copy(
                    Bucket=bucket,
                    Key=target,
                    UploadId=upload_id,
                    PartNumber=number,
                    CopySource=source,
                    CopySourceRange=f"bytes={start}-{min(start + part, size) - 1}",
                    **guard,
                )
                result = out["CopyPartResult"]
                done: CompletedPartTypeDef = {"PartNumber": number, "ETag": result["ETag"]}
                if "ChecksumSHA256" in result:
                    done["ChecksumSHA256"] = result["ChecksumSHA256"]
                parts.append(done)
            self.client.complete_multipart_upload(
                Bucket=bucket, Key=target, UploadId=upload_id, MultipartUpload={"Parts": parts}
            )
        except (ClientError, BotoCoreError) as e:
            self.abort_multipart(target, upload_id)
            raise _request_error("UploadPartCopy", source["Key"], e) from e

    def list(self, prefix: str) -> Iterator[ObjectInfo]:
        assert_prefix(prefix)
        for page in self._pages(prefix):
            for o in page:
                if "Key" not in o:
                    continue
                etag = o.get("ETag")
                yield ObjectInfo(
                    key=str(o["Key"]),
                    size=int(o.get("Size", 0)),
                    etag=str(etag).strip('"') if etag else None,
                    last_modified=o.get("LastModified"),
                )

    def presign(
        self,
        key: str,
        *,
        method: Literal["GET", "PUT"],
        expires_in: int,
        content_type: str | None = None,
    ) -> str:
        """A SigV4 query-signed URL. Only ``host`` is signed, plus ``content-type`` for a PUT."""
        assert_key(key)
        assert_expires_in(expires_in)
        params: dict[str, Any] = {"Bucket": self.config.bucket, "Key": key}
        if method == "PUT" and content_type is not None:
            params["ContentType"] = content_type
        operation = "get_object" if method == "GET" else "put_object"
        try:
            url = self.client.generate_presigned_url(operation, Params=params, ExpiresIn=expires_in)
        except (ClientError, BotoCoreError) as e:
            raise _request_error("presign", key, e) from e
        return _sorted_query(url)

    def create_multipart(
        self,
        key: str,
        *,
        content_type: str | None = None,
        metadata: Mapping[str, str] | None = None,
    ) -> str:
        assert_key(key)
        extra: dict[str, Any] = {}
        if content_type is not None:
            extra["ContentType"] = content_type
        if metadata is not None:
            extra["Metadata"] = dict(metadata)
        try:
            out = self.client.create_multipart_upload(Bucket=self.config.bucket, Key=key, **extra)
        except (ClientError, BotoCoreError) as e:
            raise _request_error("CreateMultipartUpload", key, e) from e
        return str(out["UploadId"])

    def presign_part(self, key: str, upload_id: str, number: int, *, expires_in: int) -> str:
        """A SigV4 query-signed UploadPart URL. Only ``host`` is signed."""
        assert_key(key)
        assert_expires_in(expires_in)
        params = {
            "Bucket": self.config.bucket,
            "Key": key,
            "UploadId": upload_id,
            "PartNumber": check_part_number(number),
        }
        try:
            url = self.client.generate_presigned_url(
                "upload_part", Params=params, ExpiresIn=expires_in
            )
        except (ClientError, BotoCoreError) as e:
            raise _request_error("presign", key, e) from e
        return _sorted_query(url)

    def upload_part(self, key: str, upload_id: str, number: int, body: bytes) -> None:
        assert_key(key)
        try:
            self.client.upload_part(
                Bucket=self.config.bucket,
                Key=key,
                UploadId=upload_id,
                PartNumber=check_part_number(number),
                Body=body,
            )
        except ClientError as e:
            if _code(e) == "NoSuchUpload":
                raise multipart_error("storage.multipart.unknown", key, upload_id) from e
            raise _request_error("UploadPart", key, e) from e
        except BotoCoreError as e:
            raise _request_error("UploadPart", key, e) from e

    def complete_multipart(self, key: str, upload_id: str) -> None:
        """Complete the upload from the parts that the store lists, so no client reports an
        ETag."""
        assert_key(key)
        parts: list[CompletedPartTypeDef] = []
        marker = 0
        try:
            while True:
                listed = self.client.list_parts(
                    Bucket=self.config.bucket,
                    Key=key,
                    UploadId=upload_id,
                    PartNumberMarker=marker,
                )
                parts += [
                    {"PartNumber": p["PartNumber"], "ETag": p["ETag"]}
                    for p in listed.get("Parts", [])
                ]
                if not listed.get("IsTruncated"):
                    break
                marker = int(listed["NextPartNumberMarker"])
            if not parts:
                raise multipart_error("storage.multipart.empty", key, upload_id)
            self.client.complete_multipart_upload(
                Bucket=self.config.bucket,
                Key=key,
                UploadId=upload_id,
                MultipartUpload={"Parts": sorted(parts, key=lambda p: int(p["PartNumber"]))},
            )
        except ClientError as e:
            if _code(e) == "NoSuchUpload":
                raise multipart_error("storage.multipart.unknown", key, upload_id) from e
            raise _request_error("CompleteMultipartUpload", key, e) from e
        except BotoCoreError as e:
            raise _request_error("CompleteMultipartUpload", key, e) from e

    def abort_multipart(self, key: str, upload_id: str) -> None:
        assert_key(key)
        try:
            self.client.abort_multipart_upload(
                Bucket=self.config.bucket, Key=key, UploadId=upload_id
            )
        except ClientError as e:
            if _code(e) == "NoSuchUpload" or _is_not_found(e):
                return
            raise _request_error("AbortMultipartUpload", key, e) from e
        except BotoCoreError as e:
            raise _request_error("AbortMultipartUpload", key, e) from e

    def presign_checked(
        self, key: str, *, sha256: str, expires_in: int, content_type: str | None = None
    ) -> CheckedPut:
        """A PUT signed to the body's SHA-256. S3 and R2 refuse other bytes. The client sends
        the ``x-amz-checksum-sha256`` header of the result."""
        assert_key(key)
        assert_expires_in(expires_in)
        checksum = base64.b64encode(bytes.fromhex(check_sha256(sha256))).decode("ascii")
        params: dict[str, Any] = {
            "Bucket": self.config.bucket,
            "Key": key,
            "ChecksumSHA256": checksum,
        }
        headers = {"x-amz-checksum-sha256": checksum}
        if content_type is not None:
            params["ContentType"] = content_type
            headers["content-type"] = content_type
        try:
            url = self.client.generate_presigned_url(
                "put_object", Params=params, ExpiresIn=expires_in
            )
        except (ClientError, BotoCoreError) as e:
            raise _request_error("presign", key, e) from e
        return CheckedPut(_sorted_query(url), headers)

    def checksum(self, key: str) -> str | None:
        """The full-object SHA-256 of HeadObject with ``ChecksumMode``. A multipart object
        reports a checksum of part checksums (``COMPOSITE``), which gives None. A store that
        sends no ``ChecksumType`` marks a composite value with a part count suffix, ``-<n>``."""
        assert_key(key)
        try:
            out = self.client.head_object(
                Bucket=self.config.bucket, Key=key, ChecksumMode="ENABLED"
            )
        except ClientError as e:
            if _is_not_found(e):
                raise not_found(key, self.name) from e
            raise _request_error("HeadObject", key, e) from e
        except BotoCoreError as e:
            raise _request_error("HeadObject", key, e) from e
        value = out.get("ChecksumSHA256")
        if not value or out.get("ChecksumType", "FULL_OBJECT") != "FULL_OBJECT":
            return None
        if re.fullmatch(r".+-\d+", value):
            return None
        try:
            return base64.b64decode(value, validate=True).hex()
        except (binascii.Error, ValueError) as e:
            raise LaunchwrightError(
                "storage.s3.request",
                f"S3 HeadObject of '{key}' gave a checksum that is not base64",
                context={"op": "HeadObject", "key": key},
            ) from e
