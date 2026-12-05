"""The overlay of a host with no store key, through the gpu broker.

A rented host holds its broker token and no storage credential. ``BrokerOverlays.resolve`` asks
``GET /v1/overlay?code=<C>&target=<T>`` with the bearer token. The broker refuses a code that is
not the target code of the host, and answers a presigned GET of the tarball with the fields of its
``target.json`` pointer. ``download`` reads the URL with no token, and ``ReleaseHost.install``
checks the size and the sha256. No URL and no token goes to a log line or an error.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import httpx
from launchwright.kernel import LaunchwrightError

from .overlay import OverlayRef

#: Broker answers that name the error of the host, by status.
REFUSALS = {
    401: ("gpu-image.broker.denied", "the broker refused the token of this host"),
    403: ("gpu-image.broker.denied", "the broker refused the token of this host"),
    404: ("gpu-image.overlay.missing", "the broker store holds no overlay of this code"),
    409: ("gpu-image.overlay.code", "the broker refused the code: it is not the target code"),
}


@dataclass(frozen=True)
class SignedOverlay:
    """The pointer of an overlay and its presigned GET."""

    ref: OverlayRef
    url: str


class BrokerOverlays:
    """Overlay URLs from the broker at ``broker_url`` for the host of ``token``."""

    def __init__(
        self,
        broker_url: str,
        token: str,
        *,
        http: httpx.Client | None = None,
        timeout: float = 60.0,
    ) -> None:
        self.endpoint = f"{broker_url.rstrip('/')}/v1/overlay"
        self._token = token
        self._http = http or httpx.Client(timeout=timeout)

    def resolve(self, target: str, base: str, code: str) -> SignedOverlay:
        """The signed overlay ``code`` of ``target``. The pointer must name ``base`` too."""
        context = {"target": target, "base": base, "code": code}
        try:
            reply = self._http.get(
                self.endpoint,
                params={"code": code, "target": target},
                headers={"authorization": f"Bearer {self._token}"},
            )
        except httpx.HTTPError as error:
            raise LaunchwrightError(
                "gpu-image.broker.unreachable",
                f"the broker is unreachable ({type(error).__name__})",
                context=context,
            ) from error
        if reply.status_code in REFUSALS:
            error_code, message = REFUSALS[reply.status_code]
            raise LaunchwrightError(error_code, message, context=context)
        body = self._body(reply, context)
        ref = OverlayRef.from_fields(body)
        if (ref.target, ref.base, ref.code) != (target, base, code):
            raise LaunchwrightError(
                "gpu-image.broker.reply", "the broker named another overlay", context=context
            )
        return SignedOverlay(ref, str(body["url"]))

    @staticmethod
    def _body(reply: httpx.Response, context: dict[str, str]) -> dict[str, Any]:
        if reply.status_code != 200:
            raise LaunchwrightError(
                "gpu-image.broker.reply",
                f"the broker answered {reply.status_code}",
                context={**context, "status": str(reply.status_code)},
            )
        try:
            body = reply.json()
        except ValueError as error:
            raise LaunchwrightError(
                "gpu-image.broker.reply", "the broker reply is not JSON", context=context
            ) from error
        if not isinstance(body, dict) or not isinstance(body.get("url"), str):
            raise LaunchwrightError(
                "gpu-image.broker.reply", "the broker reply has no url", context=context
            )
        return body

    def download(self, signed: SignedOverlay) -> bytes:
        """The bytes of the presigned GET. The store gets no broker token."""
        ref = signed.ref
        context = {"target": ref.target, "base": ref.base, "code": ref.code}
        try:
            reply = self._http.get(signed.url)
        except httpx.HTTPError as error:
            raise LaunchwrightError(
                "gpu-image.overlay.missing",
                f"the overlay download failed ({type(error).__name__})",
                context=context,
            ) from error
        if reply.status_code != 200:
            raise LaunchwrightError(
                "gpu-image.overlay.missing",
                f"the overlay download answered {reply.status_code}",
                context=context,
            )
        return reply.content

    def close(self) -> None:
        self._http.close()
