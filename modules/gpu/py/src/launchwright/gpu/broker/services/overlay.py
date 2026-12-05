"""The broker-signed overlay of a host with no store key.

``lw-gpu update <target>`` puts the tarball and its ``target.json`` pointer into the store.
``lw-gpu update --host`` on a rented host asks ``GET /v1/overlay`` for the overlay of its target
code. The broker answers a presigned GET of the tarball and the fields of the pointer. No URL goes
to a log line or an error.
"""

from __future__ import annotations

from dataclasses import asdict
from datetime import datetime

from launchwright.gpu_image import read_pointer
from launchwright.kernel import LaunchwrightError
from launchwright.storage import StorageDriver

from .wire import OverlayReply


def code_refused(code: str, reason: str) -> LaunchwrightError:
    return LaunchwrightError(
        "gpu.overlay.code",
        f"code {code} is not the target code of the host: {reason}",
        context={"code": code},
    )


def overlay_reply(
    driver: StorageDriver,
    prefix: str,
    target: str,
    base: str,
    code: str,
    *,
    expires_in: int,
    now: datetime,
) -> OverlayReply:
    """A presigned GET of the published overlay ``code`` of ``target`` and ``base``. Raise
    ``gpu.overlay.missing`` when the pointer names another code or the tarball is gone."""
    ref = read_pointer(driver, prefix, target, base)
    if ref is None or ref.code != code or driver.head(ref.key) is None:
        raise LaunchwrightError(
            "gpu.overlay.missing",
            "the store holds no published overlay of this code",
            context={"target": target, "base": base, "code": code},
        )
    url = driver.presign(ref.key, method="GET", expires_in=expires_in)
    expires_at = int(now.timestamp()) + expires_in
    return OverlayReply(url=url, expires_in=expires_in, expires_at=expires_at, **asdict(ref))
