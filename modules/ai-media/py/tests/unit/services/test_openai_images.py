import json
from collections.abc import Callable

import pytest
import respx
from launchwright.ai_media import (
    ImageEditParams,
    ImageParams,
    OpenAiCompatibleImageDriver,
    OpenAiCompatibleImageEditDriver,
)
from launchwright.ai_media.drivers.image.fake import solid_png
from launchwright.ai_media.testing import raises

Recorded = Callable[[str], respx.MockRouter]
BASE = "https://api.openai.test/v1"
CFG = {"baseUrl": BASE, "apiKey": "sk-test-not-a-key"}


@pytest.fixture
def http_routes(recorded: Recorded) -> respx.MockRouter:
    return recorded("image-openai.json")


def test_generate_sends_the_model_prompt_and_size(http_routes: respx.MockRouter) -> None:
    png = OpenAiCompatibleImageDriver(CFG).generate(
        "a red fox", ImageParams(width=1536, height=1024, extra={"quality": "high"})
    )
    assert png.startswith(b"\x89PNG")
    request = http_routes.calls.last.request
    assert request.headers["authorization"] == "Bearer sk-test-not-a-key"
    assert json.loads(request.content) == {
        "model": "gpt-image-1",
        "prompt": "a red fox",
        "n": 1,
        "size": "1536x1024",
        "quality": "high",
    }


def test_a_dall_e_model_asks_for_base64(http_routes: respx.MockRouter) -> None:
    OpenAiCompatibleImageDriver(CFG).generate("a fox", ImageParams(model="dall-e-3"))
    body = json.loads(http_routes.calls.last.request.content)
    assert (body["model"], body["response_format"]) == ("dall-e-3", "b64_json")


def test_edit_uploads_the_source_and_the_mask(http_routes: respx.MockRouter) -> None:
    mask = solid_png(8, 8, (255, 255, 255))
    OpenAiCompatibleImageEditDriver(CFG).edit(
        solid_png(8, 8, (1, 2, 3)), "make it blue", ImageEditParams(mask=mask)
    )
    body = http_routes.calls.last.request.content.decode("latin-1")
    for part in (
        'name="model"\r\n\r\ngpt-image-1',
        'name="prompt"\r\n\r\nmake it blue',
        'name="image"; filename="source.png"',
        'name="mask"; filename="mask.png"',
    ):
        assert part in body, part


def test_a_body_without_a_png_is_output_invalid(http_routes: respx.MockRouter) -> None:
    http_routes.post("https://other.test/v1/images/generations").respond(
        200, json={"data": [{"b64_json": "R0lGODlhAQABAAAAACw="}]}
    )
    driver = OpenAiCompatibleImageDriver({"baseUrl": "https://other.test/v1"})
    raises("ai-media.output.invalid", lambda: driver.generate("a fox"))


def test_a_negative_prompt_needs_the_capability() -> None:
    driver = OpenAiCompatibleImageDriver(CFG)
    raises(
        "ai-media.capability.missing",
        lambda: driver.generate("a fox", ImageParams(negative_prompt="blur")),
    )
