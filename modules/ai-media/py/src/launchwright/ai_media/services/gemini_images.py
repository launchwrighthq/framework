"""Image calls of the Gemini API.

An ``imagen-*`` model goes through ``:predict``. Any other model goes through
``:generateContent`` with the ``IMAGE`` response modality, and takes a source image to edit.
The key goes in the ``x-goog-api-key`` header, never in the URL.
"""

from __future__ import annotations

import base64
import math
from collections.abc import Mapping
from typing import Any

import httpx
from launchwright.kernel import LaunchwrightError
from pydantic import Field

from .config import DriverConfig
from .errors import output_invalid
from .http import HttpApi
from .openai_images import png_or_fail

GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta"


class GeminiImagesConfig(DriverConfig):
    """Config of a ``gemini`` image or image_edit driver."""

    base_url: str = Field(default=GEMINI_BASE_URL, min_length=1)
    api_key: str | None = Field(default=None, min_length=1)
    model: str = Field(default="gemini-2.5-flash-image", min_length=1)
    timeout: float = Field(default=300.0, gt=0)


def aspect_ratio(width: int, height: int) -> str:
    """``1024x768`` gives ``4:3``."""
    g = math.gcd(width, height)
    return f"{width // g}:{height // g}"


class GeminiImages:
    """One Gemini endpoint. ``kind`` and ``driver`` name the caller in errors."""

    def __init__(
        self, kind: str, driver: str, cfg: Mapping[str, Any] | None, client: httpx.Client | None
    ) -> None:
        config = GeminiImagesConfig.model_validate(dict(cfg or {}))
        self.kind = kind
        self.driver = driver
        self.model = config.model
        headers = {"x-goog-api-key": config.api_key} if config.api_key else {}
        self.api = HttpApi(
            driver, config.base_url, headers=headers, timeout=config.timeout, client=client
        )

    def generate(
        self,
        prompt: str,
        aspect: str | None,
        *,
        model: str | None,
        source: bytes | None,
        extra: Mapping[str, Any],
    ) -> bytes:
        """One PNG. ``source`` is a PNG to edit; an ``imagen`` model takes none."""
        chosen = model or self.model
        if chosen.startswith("imagen"):
            if source is not None:
                raise LaunchwrightError(
                    "ai-media.params.invalid",
                    f"{self.kind} driver '{self.driver}': model '{chosen}' cannot edit an image",
                    context={"kind": self.kind, "param": "model", "value": chosen},
                )
            return self._predict(chosen, prompt, aspect, extra)
        return self._content(chosen, prompt, aspect, source, extra)

    def _predict(
        self, model: str, prompt: str, aspect: str | None, extra: Mapping[str, Any]
    ) -> bytes:
        params: dict[str, Any] = {"sampleCount": 1}
        if aspect:
            params["aspectRatio"] = aspect
        body = {"instances": [{"prompt": prompt}], "parameters": params, **extra}
        answer = self.api.json("POST", f"models/{model}:predict", json=body)
        found = [
            p.get("bytesBase64Encoded")
            for p in (answer.get("predictions") if isinstance(answer, Mapping) else None) or []
        ]
        return self._png(next((f for f in found if isinstance(f, str)), None))

    def _content(
        self,
        model: str,
        prompt: str,
        aspect: str | None,
        source: bytes | None,
        extra: Mapping[str, Any],
    ) -> bytes:
        config: dict[str, Any] = {"responseModalities": ["IMAGE"], "candidateCount": 1}
        if aspect:
            config["imageConfig"] = {"aspectRatio": aspect}
        parts: list[dict[str, Any]] = []
        if source is not None:
            encoded = base64.b64encode(source).decode("ascii")
            parts.append({"inlineData": {"mimeType": "image/png", "data": encoded}})
        parts.append({"text": prompt})
        body = {
            "contents": [{"role": "user", "parts": parts}],
            "generationConfig": config,
            **extra,
        }
        answer = self.api.json("POST", f"models/{model}:generateContent", json=body)
        candidates = answer.get("candidates") if isinstance(answer, Mapping) else None
        for candidate in candidates or []:
            for part in (candidate.get("content") or {}).get("parts") or []:
                data = (part.get("inlineData") or {}).get("data")
                if isinstance(data, str):
                    return self._png(data)
        return self._png(None)

    def _png(self, encoded: str | None) -> bytes:
        if encoded is None:
            raise output_invalid(self.kind, self.driver, "the body has no image")
        return png_or_fail(self.kind, self.driver, encoded)
