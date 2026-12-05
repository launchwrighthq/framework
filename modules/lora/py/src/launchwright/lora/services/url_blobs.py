"""The GET and the PUT of presigned URLs with the standard library, for a host replica.

``url_get`` and ``url_put`` fit the ``get`` and ``put`` of ``run_typed_train_call``. A presigned
URL is a credential, so no error context holds it.
"""

from __future__ import annotations

import asyncio
import urllib.error
import urllib.request
from pathlib import Path

from launchwright.kernel import LaunchwrightError

#: Seconds without a byte before a transfer fails.
TIMEOUT_SECONDS = 600.0


def transfer_error(method: str, error: OSError) -> LaunchwrightError:
    status = error.code if isinstance(error, urllib.error.HTTPError) else None
    return LaunchwrightError(
        "lora.call.transfer",
        f"the {method} of a presigned URL failed",
        context={"method": method, "status": status},
    )


def check_scheme(url: str) -> None:
    if not url.startswith(("https://", "http://")):
        raise LaunchwrightError(
            "lora.call.transfer", "a presigned URL is HTTP or HTTPS", context={"method": "url"}
        )


def get_blocking(url: str, timeout: float) -> bytes:
    check_scheme(url)
    try:
        with urllib.request.urlopen(url, timeout=timeout) as response:
            body: bytes = response.read()
            return body
    except OSError as error:
        raise transfer_error("GET", error) from error


def put_blocking(url: str, path: Path, timeout: float) -> None:
    """Stream ``path`` with its length. The store refuses a chunked body on a presigned PUT."""
    check_scheme(url)
    size = path.stat().st_size
    try:
        with path.open("rb") as body:
            request = urllib.request.Request(
                url, data=body, method="PUT", headers={"Content-Length": str(size)}
            )
            with urllib.request.urlopen(request, timeout=timeout):
                return
    except OSError as error:
        raise transfer_error("PUT", error) from error


async def url_get(url: str) -> bytes:
    return await asyncio.to_thread(get_blocking, url, TIMEOUT_SECONDS)


async def url_put(url: str, path: Path) -> None:
    await asyncio.to_thread(put_blocking, url, path, TIMEOUT_SECONDS)
