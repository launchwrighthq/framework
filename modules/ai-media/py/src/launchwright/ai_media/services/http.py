"""A small JSON and bytes client over httpx for the HTTP drivers of ai-media.

Every transport error and every status of 400 or more becomes a ``LaunchwrightError``. The
messages name the driver, the method and the path. They never hold a header value.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

import httpx
from launchwright.kernel import LaunchwrightError

#: The number of response body characters that an error keeps.
BODY_EXCERPT = 300


class HttpApi:
    """One base URL, fixed headers and a timeout. ``client`` replaces the httpx client."""

    def __init__(
        self,
        driver: str,
        base_url: str,
        *,
        headers: Mapping[str, str] | None = None,
        timeout: float = 120.0,
        client: httpx.Client | None = None,
    ) -> None:
        self.driver = driver
        self.client = client or httpx.Client(
            base_url=base_url, headers=dict(headers or {}), timeout=timeout
        )

    def request(
        self,
        method: str,
        path: str,
        *,
        json: Any = None,
        data: Mapping[str, Any] | None = None,
        files: Any = None,
        params: Mapping[str, str] | None = None,
    ) -> httpx.Response:
        """Send one request. Raise ``ai-media.http.failed`` or ``ai-media.http.status``."""
        try:
            response = self.client.request(
                method, path, json=json, data=data, files=files, params=params
            )
        except httpx.HTTPError as e:
            raise LaunchwrightError(
                "ai-media.http.failed",
                f"{self.driver}: {method} {path} failed: {type(e).__name__}",
                context={"driver": self.driver, "method": method, "path": path},
            ) from e
        if response.status_code >= 400:
            raise LaunchwrightError(
                "ai-media.http.status",
                f"{self.driver}: {method} {path} gave status {response.status_code}",
                context={
                    "driver": self.driver,
                    "method": method,
                    "path": path,
                    "status": response.status_code,
                    "body": response.text[:BODY_EXCERPT],
                },
            )
        return response

    def json(self, method: str, path: str, **kwargs: Any) -> Any:
        """Send one request and decode the JSON body. Raise ``ai-media.http.body``."""
        response = self.request(method, path, **kwargs)
        try:
            return response.json()
        except ValueError as e:
            raise LaunchwrightError(
                "ai-media.http.body",
                f"{self.driver}: {method} {path} gave a body that is not JSON",
                context={"driver": self.driver, "path": path, "body": response.text[:BODY_EXCERPT]},
            ) from e

    def close(self) -> None:
        self.client.close()


def bearer(api_key: str | None) -> dict[str, str]:
    """The ``authorization`` header of an API key, or no header."""
    return {"authorization": f"Bearer {api_key}"} if api_key else {}
