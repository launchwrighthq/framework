"""The ``bunny`` storage driver: Bunny Storage over its REST API. TS twin: ``bunny.mts``.

``https://<region>.storage.bunnycdn.com/<zone>/<path>`` with the ``AccessKey`` header. Bunny has
no presign and no server-side copy, so ``copy`` reads the object and writes it again through
this process. The access key goes only into the header, never into an error or a log line.
"""

from __future__ import annotations

import builtins
import hashlib
from collections.abc import Iterator, Mapping
from datetime import UTC, datetime
from typing import Any, Literal
from urllib.parse import quote

import httpx
from launchwright.kernel import (
    BaseDriver,
    LaunchwrightError,
    ProviderCall,
    ProviderOptions,
    client_send_sync,
    provider_request,
)
from launchwright.storage.services.keys import assert_key, assert_prefix
from pydantic import BaseModel, ConfigDict, Field

from .contract import (
    STORAGE_SPEC_VERSION,
    ObjectInfo,
    StorageBody,
    body_bytes,
    missing_capability,
    not_found,
)


class BunnyConfig(BaseModel):
    """Config of the ``bunny`` driver. The keys are those of the TS config."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    zone: str = Field(min_length=1)
    access_key: str = Field(alias="accessKey", min_length=1)
    #: ``de`` (Falkenstein, the default), ``uk``, ``se``, ``ny``, ``la``, ``sg``, ``syd``, ``br``.
    region: str = Field(default="de", pattern=r"^[a-z]{2,4}$")
    #: Replaces the region host, for example for a proxy.
    endpoint: str | None = None
    timeout_ms: int = Field(default=30_000, alias="timeoutMs", gt=0)


_REFUSALS = tuple(range(400, 600))
"""The 4xx and 5xx statuses. ``provider_request`` returns them, and each method reads them."""


def bunny_host(region: str) -> str:
    """``storage.bunnycdn.com`` for ``de``, else ``<region>.storage.bunnycdn.com``."""
    return "storage.bunnycdn.com" if region == "de" else f"{region}.storage.bunnycdn.com"


class BunnyStorageDriver(BaseDriver):
    """Bunny Storage. No capability: no presign, no server-side copy, no multipart."""

    def __init__(self, cfg: Mapping[str, Any], *, client: httpx.Client | None = None) -> None:
        super().__init__("bunny", STORAGE_SPEC_VERSION, [])
        self.config = BunnyConfig.model_validate(dict(cfg))
        host = (self.config.endpoint or f"https://{bunny_host(self.config.region)}").rstrip("/")
        self._base = f"{host}/{quote(self.config.zone, safe='')}"
        self.client = client or httpx.Client(timeout=self.config.timeout_ms / 1000)

    def _request(
        self,
        method: str,
        path: str,
        *,
        content: bytes | None = None,
        headers: Mapping[str, str] | None = None,
    ) -> httpx.Response:
        """Send one request through ``provider_request``, which follows no redirect, so the
        access key stays with Bunny. A 3xx raises ``storage.bunny.redirect``."""
        sent = {**(headers or {}), "AccessKey": self.config.access_key}
        url = f"{self._base}/{quote(path)}"
        call = ProviderCall(url=url, method=method, headers=sent, body=content)
        options = ProviderOptions(
            area="storage.bunny",
            supplier="Bunny Storage",
            allow=_REFUSALS,
            expect="raw",
            accept="*/*",
        )
        try:
            response: httpx.Response = provider_request(
                client_send_sync(self.client), call, options
            ).body
        except LaunchwrightError as e:
            raise self._no_answer(e, method, path) from (e.__cause__ or e)
        return response

    @staticmethod
    def _no_answer(error: LaunchwrightError, method: str, path: str) -> LaunchwrightError:
        """The error of a request with no answer, or with a redirect that was not followed."""
        if error.code == "storage.bunny.redirect":
            status = error.context.get("status")
            return LaunchwrightError(
                "storage.bunny.redirect",
                f"Bunny Storage {method} /{path} answered a redirect {status}, "
                "which is not followed",
                context={"method": method, "path": path, "status": status},
            )
        return LaunchwrightError(
            "storage.bunny.request",
            f"Bunny Storage {method} /{path} failed: no response",
            context={"method": method, "path": path},
        )

    def _unsupported(self, key: str) -> LaunchwrightError:
        return LaunchwrightError(
            "storage.option.unsupported",
            "Bunny Storage keeps no metadata and no cache control per object",
            context={"driver": self.name, "key": key},
        )

    @staticmethod
    def _fail(res: httpx.Response, method: str, path: str) -> LaunchwrightError:
        return LaunchwrightError(
            "storage.bunny.request",
            f"Bunny Storage {method} /{path} returned {res.status_code}",
            context={
                "method": method,
                "path": path,
                "status": res.status_code,
                "body": res.text[:200],
            },
        )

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
        """Send the body with its SHA-256 in the ``Checksum`` header. Bunny refuses a body that
        differs from it."""
        assert_key(key)
        if metadata is not None or cache_control is not None:
            raise self._unsupported(key)
        data = body_bytes(body)
        headers = {
            "Content-Type": content_type or "application/octet-stream",
            "Checksum": hashlib.sha256(data).hexdigest().upper(),
            **{k: str(v) for k, v in (provider_options or {}).get("bunny", {}).items()},
        }
        res = self._request("PUT", key, content=data, headers=headers)
        if not res.is_success:
            raise self._fail(res, "PUT", key)

    def get(self, key: str) -> bytes | None:
        assert_key(key)
        res = self._request("GET", key)
        if res.status_code == 404:
            return None
        if not res.is_success:
            raise self._fail(res, "GET", key)
        return res.content

    def head(self, key: str) -> ObjectInfo | None:
        assert_key(key)
        cut = key.rfind("/") + 1
        name = key[cut:]
        for entry in self._list_dir(key[:cut]):
            if not entry.get("IsDirectory") and entry.get("ObjectName") == name:
                return self._info(entry)
        return None

    def delete(self, key: str) -> None:
        assert_key(key)
        res = self._request("DELETE", key)
        if res.status_code == 404:
            return
        if not res.is_success:
            raise self._fail(res, "DELETE", key)

    def delete_prefix(self, prefix: str) -> int:
        assert_prefix(prefix, non_empty=True)
        keys = [item.key for item in self.list(prefix)]
        for key in keys:
            self.delete(key)
        return len(keys)

    def copy(
        self,
        source: str,
        target: str,
        *,
        metadata: Mapping[str, str] | None = None,
        checksum: bool = True,
        content_type: str | None = None,
    ) -> None:
        """Read the object and write it again: Bunny has no server-side copy.

        ``metadata`` raises ``storage.option.unsupported``. ``checksum`` changes nothing. The
        target gets ``content_type``, else the content type of the source.
        """
        assert_key(target)
        if metadata is not None:
            raise self._unsupported(target)
        info = self.head(source)
        data = self.get(source) if info is not None else None
        if info is None or data is None:
            raise not_found(source, self.name)
        self.put(target, data, content_type=content_type or info.content_type)

    def list(self, prefix: str) -> Iterator[ObjectInfo]:
        assert_prefix(prefix)
        yield from self._walk(prefix[: prefix.rfind("/") + 1], prefix)

    def _walk(self, folder: str, prefix: str) -> Iterator[ObjectInfo]:
        for entry in self._list_dir(folder):
            key = f"{folder}{entry['ObjectName']}"
            if entry.get("IsDirectory"):
                if f"{key}/".startswith(prefix) or prefix.startswith(f"{key}/"):
                    yield from self._walk(f"{key}/", prefix)
            elif key.startswith(prefix):
                yield self._info(entry)

    def _list_dir(self, folder: str) -> builtins.list[dict[str, Any]]:
        """The entries of one folder (``folder`` is empty or ends with ``/``). A missing folder
        is empty."""
        res = self._request("GET", folder, headers={"Accept": "application/json"})
        if res.status_code == 404:
            return []
        if not res.is_success:
            raise self._fail(res, "GET", folder)
        entries: builtins.list[dict[str, Any]] = res.json()
        return sorted(entries, key=lambda e: str(e["ObjectName"]))

    def _info(self, entry: Mapping[str, Any]) -> ObjectInfo:
        zone_prefix = f"/{self.config.zone}/"
        path = str(entry["Path"])
        folder = path[len(zone_prefix) :] if path.startswith(zone_prefix) else path.lstrip("/")
        changed = str(entry["LastChanged"]).removesuffix("Z")
        return ObjectInfo(
            key=f"{folder}{entry['ObjectName']}",
            size=int(entry["Length"]),
            content_type=entry.get("ContentType") or None,
            etag=entry.get("Checksum") or None,
            last_modified=datetime.fromisoformat(changed).replace(tzinfo=UTC),
        )

    def presign(
        self,
        key: str,
        *,
        method: Literal["GET", "PUT"],
        expires_in: int,
        content_type: str | None = None,
    ) -> str:
        assert_key(key)
        raise missing_capability(self.name, "presign")

    def close(self) -> None:
        self.client.close()
