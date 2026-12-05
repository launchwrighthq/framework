"""Calls of the OpenAI images API: ``images/generations`` and ``images/edits``.

OpenAI and servers with the same API take these calls. The answer holds base64 images. A
``dall-e`` model gives base64 only when the call asks for ``b64_json``.
"""

from __future__ import annotations

import base64
from collections.abc import Mapping
from typing import Any

import httpx
from launchwright.ai_media.drivers.image.contract import PNG_MAGIC
from pydantic import Field

from .config import DriverConfig
from .errors import output_invalid
from .http import HttpApi, bearer

OPENAI_BASE_URL = "https://api.openai.com/v1"
#: The media type of a source file by its suffix. Bytes without a known suffix go as PNG.
IMAGE_TYPES = {"png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg", "webp": "image/webp"}


class OpenAiImagesConfig(DriverConfig):
    """Config of an ``openai-compatible`` image or image_edit driver. ``baseUrl`` ends with
    ``/v1``."""

    base_url: str = Field(default=OPENAI_BASE_URL, min_length=1)
    api_key: str | None = Field(default=None, min_length=1)
    model: str = Field(default="gpt-image-1", min_length=1)
    timeout: float = Field(default=300.0, gt=0)


class OpenAiImages:
    """One images API endpoint. ``kind`` and ``driver`` name the caller in errors."""

    def __init__(
        self, kind: str, driver: str, cfg: Mapping[str, Any] | None, client: httpx.Client | None
    ) -> None:
        config = OpenAiImagesConfig.model_validate(dict(cfg or {}))
        self.kind = kind
        self.driver = driver
        self.model = config.model
        self.api = HttpApi(
            driver,
            config.base_url,
            headers=bearer(config.api_key),
            timeout=config.timeout,
            client=client,
        )

    def _fields(self, model: str | None, prompt: str, extra: Mapping[str, Any]) -> dict[str, Any]:
        chosen = model or self.model
        fields: dict[str, Any] = {"model": chosen, "prompt": prompt, "n": 1}
        if chosen.startswith("dall-e"):
            fields["response_format"] = "b64_json"
        return {**fields, **extra}

    def generate(
        self, prompt: str, size: str, *, model: str | None, extra: Mapping[str, Any]
    ) -> bytes:
        """One PNG from ``images/generations``."""
        body = self._fields(model, prompt, {"size": size, **extra})
        return self._png(self.api.json("POST", "images/generations", json=body))

    def edit(
        self,
        source: tuple[bytes, str],
        prompt: str,
        *,
        model: str | None,
        mask: bytes | None,
        extra: Mapping[str, Any],
    ) -> bytes:
        """One PNG from ``images/edits``. ``source`` is the image bytes and a file name."""
        form = {k: str(v) for k, v in self._fields(model, prompt, extra).items()}
        data, name = source
        suffix = name.rsplit(".", 1)[-1].lower() if "." in name else ""
        media_type = IMAGE_TYPES.get(suffix)
        if media_type is None:
            name, media_type = "source.png", "image/png"
        files: list[tuple[str, tuple[str, bytes, str]]] = [("image", (name, data, media_type))]
        if mask is not None:
            files.append(("mask", ("mask.png", mask, "image/png")))
        return self._png(self.api.json("POST", "images/edits", data=form, files=files))

    def _png(self, body: Any) -> bytes:
        items = body.get("data") if isinstance(body, Mapping) else None
        encoded = next((d.get("b64_json") for d in items or [] if d.get("b64_json")), None)
        if not isinstance(encoded, str):
            raise output_invalid(self.kind, self.driver, "the body has no base64 image")
        return png_or_fail(self.kind, self.driver, encoded)


def png_or_fail(kind: str, driver: str, encoded: str) -> bytes:
    """The bytes of a base64 PNG. Raise ``ai-media.output.invalid`` for any other data."""
    try:
        data = base64.b64decode(encoded, validate=True)
    except ValueError as e:
        raise output_invalid(kind, driver, "the image is not base64") from e
    if not data.startswith(PNG_MAGIC):
        raise output_invalid(kind, driver, "the image is not a PNG")
    return data
