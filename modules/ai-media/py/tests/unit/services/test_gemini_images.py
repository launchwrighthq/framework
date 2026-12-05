import base64
import json
from collections.abc import Callable

import pytest
import respx
from launchwright.ai_media import GeminiImageDriver, GeminiImageEditDriver, ImageParams
from launchwright.ai_media.drivers.image.fake import solid_png
from launchwright.ai_media.services.gemini_images import aspect_ratio
from launchwright.ai_media.testing import raises

Recorded = Callable[[str], respx.MockRouter]
CFG = {"baseUrl": "https://gemini.test/v1beta", "apiKey": "g-test-key"}


@pytest.fixture
def http_routes(recorded: Recorded) -> respx.MockRouter:
    return recorded("image-gemini.json")


def test_aspect_ratio_reduces_the_size() -> None:
    assert aspect_ratio(1920, 1080) == "16:9"
    assert aspect_ratio(1024, 1024) == "1:1"


def test_an_imagen_model_goes_through_predict(http_routes: respx.MockRouter) -> None:
    png = GeminiImageDriver(CFG).generate(
        "a cat", ImageParams(width=1920, height=1080, model="imagen-4.0-generate-001")
    )
    assert png.startswith(b"\x89PNG")
    request = http_routes.calls.last.request
    assert request.headers["x-goog-api-key"] == "g-test-key"
    assert "g-test-key" not in str(request.url)
    assert json.loads(request.content) == {
        "instances": [{"prompt": "a cat"}],
        "parameters": {"sampleCount": 1, "aspectRatio": "16:9"},
    }


def test_a_gemini_model_asks_for_the_image_modality(http_routes: respx.MockRouter) -> None:
    GeminiImageDriver(CFG).generate("a cat", ImageParams(width=1024, height=768))
    body = json.loads(http_routes.calls.last.request.content)
    assert body["generationConfig"] == {
        "responseModalities": ["IMAGE"],
        "candidateCount": 1,
        "imageConfig": {"aspectRatio": "4:3"},
    }
    assert body["contents"][0]["parts"] == [{"text": "a cat"}]


def test_edit_sends_the_source_before_the_prompt(http_routes: respx.MockRouter) -> None:
    source = solid_png(8, 8, (1, 2, 3))
    GeminiImageEditDriver(CFG).edit(source, "make it blue")
    parts = json.loads(http_routes.calls.last.request.content)["contents"][0]["parts"]
    encoded = base64.b64encode(source).decode("ascii")
    assert parts == [
        {"inlineData": {"mimeType": "image/png", "data": encoded}},
        {"text": "make it blue"},
    ]


def test_an_imagen_model_cannot_edit() -> None:
    driver = GeminiImageEditDriver({**CFG, "model": "imagen-4.0-generate-001"})
    raises("ai-media.params.invalid", lambda: driver.edit(solid_png(8, 8, (1, 2, 3)), "x"))


def test_an_answer_without_an_image_is_output_invalid(http_routes: respx.MockRouter) -> None:
    url = "https://empty.test/v1beta/models/gemini-2.5-flash-image:generateContent"
    http_routes.post(url).respond(
        200, json={"candidates": [{"content": {"parts": [{"text": "No."}]}}]}
    )
    driver = GeminiImageDriver({"baseUrl": "https://empty.test/v1beta"})
    raises("ai-media.output.invalid", lambda: driver.generate("a cat"))
