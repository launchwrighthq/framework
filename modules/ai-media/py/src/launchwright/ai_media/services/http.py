"""A small JSON and bytes client over httpx for the HTTP drivers of ai-media.

Each request goes through ``provider_request`` of the kernel, which follows no redirect. Every
transport error, every redirect and every status of 400 or more becomes a
``LaunchwrightError``. The messages name the driver, the method and the path. They never hold a
header value.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

import httpx
from launchwright.kernel import (
    LaunchwrightError,
    ProviderCall,
    ProviderOptions,
    client_send_sync,
    provider_request,
)

#: The number of response body characters that an error keeps.
BODY_EXCERPT = 300

_REFUSALS = tuple(range(400, 600))
"""The 4xx and 5xx statuses. ``provider_request`` returns them, and ``request`` reads the body."""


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
        """Send one request. Raise ``ai-media.http.failed`` or ``ai-media.http.status``.

        ``build_request`` encodes the body, the form and the files as ``httpx`` does, and adds
        the fixed headers of the client.
        """
        built = self.client.build_request(
            method, path, json=json, data=data, files=files, params=params
        )
        call = ProviderCall(
            url=str(built.url), method=method, headers=dict(built.headers), body=built.read()
        )
        options = ProviderOptions(
            area="ai-media.http",
            supplier=self.driver,
            allow=_REFUSALS,
            expect="raw",
            accept=built.headers.get("accept", "*/*"),
        )
        try:
            response: httpx.Response = provider_request(
                client_send_sync(self.client), call, options
            ).body
        except LaunchwrightError as e:
            raise self._failure(e, method, path) from (e.__cause__ or e)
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

    def _failure(self, error: LaunchwrightError, method: str, path: str) -> LaunchwrightError:
        """The error of a call that got no answer, or a redirect that was not followed."""
        context: dict[str, Any] = {"driver": self.driver, "method": method, "path": path}
        if error.code == "ai-media.http.redirect":
            status = error.context.get("status")
            return LaunchwrightError(
                "ai-media.http.status",
                f"{self.driver}: {method} {path} gave status {status}, not followed",
                context={**context, "status": status},
            )
        cause = error.__cause__ or error
        return LaunchwrightError(
            "ai-media.http.failed",
            f"{self.driver}: {method} {path} failed: {type(cause).__name__}",
            context=context,
        )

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
