import json
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest
import respx
from launchwright.ai_media import (
    ComfyUiImageEditDriver,
    FakeImageEditDriver,
    GeminiImageEditDriver,
    ImageEditParams,
    OpenAiCompatibleImageEditDriver,
)
from launchwright.ai_media.drivers.image.fake import solid_png
from launchwright.ai_media.drivers.image_edit.comfyui import ComfyEditConfig
from launchwright.ai_media.testing import EDIT_PROMPT, IMAGE_EDIT_CONTRACT, SOURCE
from launchwright.kernel.testing import contract_tests

Recorded = Callable[[str], respx.MockRouter]
FIXTURES = Path(__file__).resolve().parents[3] / "fixtures"
BINDINGS = {
    "prompt": "76.prompt",
    "negative_prompt": "77.prompt",
    "image": "78.image",
    "seed": "3.seed",
    "steps": "3.steps",
    "guidance": "3.cfg",
    "strength": "3.denoise",
    "mask": "91.image",
}


@pytest.fixture(autouse=True)
def http_routes(recorded: Recorded) -> respx.MockRouter:
    recorded("image-openai.json")
    recorded("image-gemini.json")
    return recorded("comfyui-image-edit.json")


def edit_cfg(**more: Any) -> dict[str, Any]:
    return {
        "baseUrl": "http://comfy-edit.test:8188",
        "graph": str(FIXTURES / "comfyui" / "qwen-image-edit.json"),
        "bindings": BINDINGS,
        "outputNode": "60",
        "pollSeconds": 0,
        **more,
    }


def without_mask() -> ComfyUiImageEditDriver:
    return ComfyUiImageEditDriver(
        edit_cfg(bindings={k: v for k, v in BINDINGS.items() if k != "mask"})
    )


test_fake = contract_tests(IMAGE_EDIT_CONTRACT, FakeImageEditDriver)
test_comfyui = contract_tests(IMAGE_EDIT_CONTRACT, lambda: ComfyUiImageEditDriver(edit_cfg()))
test_comfyui_without_mask = contract_tests(IMAGE_EDIT_CONTRACT, without_mask)
test_openai = contract_tests(
    IMAGE_EDIT_CONTRACT,
    lambda: OpenAiCompatibleImageEditDriver(
        {"baseUrl": "https://api.openai.test/v1", "apiKey": "sk-test-not-a-key"}
    ),
)
test_gemini = contract_tests(
    IMAGE_EDIT_CONTRACT,
    lambda: GeminiImageEditDriver({"baseUrl": "https://gemini.test/v1beta", "apiKey": "g-key"}),
)


def test_comfyui_uploads_the_source_and_the_mask_and_binds_their_names(
    http_routes: respx.MockRouter,
) -> None:
    driver = ComfyUiImageEditDriver(edit_cfg())
    mask = solid_png(64, 64, (255, 255, 255))
    driver.edit(SOURCE, EDIT_PROMPT, ImageEditParams(seed=9, strength=0.6, mask=mask))
    paths = [c.request.url.path for c in http_routes.calls]
    assert paths[:2] == ["/upload/image", "/upload/image"]
    posted = json.loads(
        next(c for c in http_routes.calls if c.request.url.path == "/prompt").request.content
    )
    graph = posted["prompt"]
    assert graph["78"]["inputs"]["image"] == "lw-edit-source.png"
    assert graph["91"]["inputs"]["image"] == "lw-edit-mask.png"
    assert graph["76"]["inputs"]["prompt"] == EDIT_PROMPT
    assert (graph["3"]["inputs"]["seed"], graph["3"]["inputs"]["denoise"]) == (9, 0.6)
    assert driver.capabilities == frozenset({"seed", "mask"})


def test_comfyui_edit_config_needs_an_image_binding() -> None:
    with pytest.raises(ValueError, match="must bind 'image'"):
        ComfyEditConfig.model_validate(edit_cfg(bindings={"prompt": "76.prompt"}))
