"""Write a verified blob back to the store through the gpu broker.

A GPU host with no storage key that fetched a blob from its source asks the broker for upload
URLs (``POST /v1/weights/upload``), puts the blob there (one PUT, or one PUT per part), and
commits it (``POST /v1/weights/commit``). The broker checks the size and the sha256 before the
blob reaches ``<prefix>/sha256/<hex>``. A 409 on upload means that the store holds the blob, and
a 413 that the blob is above the upload limit of the broker. When
a part fails, the uploader asks the broker to abort the upload (``POST /v1/weights/abort``), so
no part stays in the store. No URL and no token goes to a log line or an error.
"""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Any, BinaryIO

import httpx
from launchwright.kernel import LaunchwrightError

from .lock import LockedFile

log = logging.getLogger("launchwright.weights")


def _refused(status: int, step: str) -> LaunchwrightError:
    if status in (401, 403):
        return LaunchwrightError(
            "weights.broker.denied",
            f"the broker refused the token of this host ({status})",
            context={"status": status},
        )
    if status == 413 and step == "upload":
        return LaunchwrightError(
            "weights.write_back.too_large",
            "the blob is above the upload limit of the broker",
            context={"status": status, "step": step},
        )
    return LaunchwrightError(
        "weights.write_back.refused",
        f"the broker answered {status} to the {step}",
        context={"status": status, "step": step},
    )


class BrokerUploader:
    """A write-back that sends one blob to the store through the broker. It returns True when
    the broker stored the blob and False when the store held it already."""

    def __init__(
        self,
        broker_url: str,
        token: str,
        *,
        http: httpx.Client | None = None,
        timeout: float = 600.0,
    ) -> None:
        self.base = broker_url.rstrip("/")
        self._token = token
        self._own_http = http is None
        self._http = http or httpx.Client(timeout=timeout)

    def close(self) -> None:
        if self._own_http:
            self._http.close()

    def __call__(self, file: LockedFile, blob: Path) -> bool:
        body = {"sha256": file.sha256, "size": file.size}
        grant = self._post("upload", body)
        if grant is None:
            return False
        if grant.get("parts"):
            self._put_parts_or_abort(blob, grant, file.sha256)
        else:
            with blob.open("rb") as data:
                # A file body streams, so a large blob is never held whole.
                self._put(str(grant["url"]), data, dict(grant.get("headers") or {}))
        reply = self._post("commit", {**body, "upload_id": grant.get("upload_id")})
        return bool(reply and reply.get("stored"))

    def _post(self, step: str, body: dict[str, Any]) -> dict[str, Any] | None:
        try:
            reply = self._http.post(
                f"{self.base}/v1/weights/{step}",
                json=body,
                headers={"authorization": f"Bearer {self._token}"},
            )
        except httpx.HTTPError as error:
            raise LaunchwrightError(
                "weights.write_back.unreachable",
                f"the broker did not answer the {step}",
                context={"step": step},
            ) from error
        if step == "upload" and reply.status_code == 409:
            return None
        if reply.status_code != 200:
            raise _refused(reply.status_code, step)
        try:
            found: dict[str, Any] = reply.json()
        except ValueError as error:
            raise LaunchwrightError(
                "weights.broker.reply", f"the {step} reply is not JSON", context={"step": step}
            ) from error
        return found

    def _put_parts_or_abort(self, blob: Path, grant: dict[str, Any], sha256: str) -> None:
        try:
            self._put_parts(blob, grant["parts"], int(grant["part_bytes"]))
        except (LaunchwrightError, OSError):
            self._abort(sha256, str(grant["upload_id"]))
            raise

    def _abort(self, sha256: str, upload_id: str) -> None:
        """Ask the broker to drop the upload. A failed abort leaves the parts to the stale
        sweep of the broker, so the error of the part stays the one that the caller sees."""
        try:
            self._post("abort", {"sha256": sha256, "upload_id": upload_id})
        except LaunchwrightError as error:
            log.warning("weights: the broker did not abort the upload (%s)", error.code)

    def _put_parts(self, blob: Path, urls: list[str], part_bytes: int) -> None:
        with blob.open("rb") as data:
            for url in urls:
                self._put(url, data.read(part_bytes), {})

    def _put(self, url: str, content: bytes | BinaryIO, headers: dict[str, str]) -> None:
        try:
            reply = self._http.put(url, content=content, headers=headers)
        except httpx.HTTPError as error:
            raise LaunchwrightError(
                "weights.write_back.put", "the upload to the store broke"
            ) from error
        if reply.status_code >= 300:
            raise LaunchwrightError(
                "weights.write_back.put",
                f"the store answered {reply.status_code} to the upload",
                context={"status": reply.status_code},
            )
