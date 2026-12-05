"""``HttpError``: an error with an HTTP status. ``create_app`` answers it as JSON."""

from typing import Any

from launchwright.kernel import LaunchwrightError


class HttpError(LaunchwrightError):
    """The response body is ``{"error": {"code": ..., "message": ...}}``, as on the TS side."""

    def __init__(
        self,
        status: int,
        code: str,
        message: str,
        *,
        headers: dict[str, str] | None = None,
        context: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(code, message, context=context)
        self.status = status
        self.headers = dict(headers or {})
