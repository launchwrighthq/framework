import json
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest
import respx
from launchwright.ai_media import ComfyUiTalkingDriver, FakeTalkingDriver, TalkingParams
from launchwright.ai_media.drivers.talking.comfyui import ComfyTalkingConfig
from launchwright.ai_media.drivers.tts.fake import silent_wav
from launchwright.ai_media.testing import PORTRAIT, TALKING_CONTRACT
from launchwright.kernel.testing import contract_tests

Recorded = Callable[[str], respx.MockRouter]
FIXTURES = Path(__file__).resolve().parents[3] / "fixtures"
BINDINGS = {
    "image": "52.image",
    "audio": "58.audio",
    "prompt": "6.text",
    "seed": "3.seed",
    "steps": "3.steps",
    "width": "93.width",
    "height": "93.height",
    "fps": "82.fps",
}


@pytest.fixture(autouse=True)
def http_routes(recorded: Recorded) -> respx.MockRouter:
    return recorded("comfyui-talking.json")


def talking_cfg(**more: Any) -> dict[str, Any]:
    return {
        "baseUrl": "http://comfy-talk.test:8188",
        "graph": str(FIXTURES / "comfyui" / "wan-talking.json"),
        "bindings": BINDINGS,
        "pollSeconds": 0,
        **more,
    }


def without_prompt() -> ComfyUiTalkingDriver:
    return ComfyUiTalkingDriver(
        talking_cfg(bindings={k: v for k, v in BINDINGS.items() if k != "prompt"})
    )


test_fake = contract_tests(TALKING_CONTRACT, FakeTalkingDriver)
test_comfyui = contract_tests(TALKING_CONTRACT, lambda: ComfyUiTalkingDriver(talking_cfg()))
test_comfyui_without_prompt = contract_tests(TALKING_CONTRACT, without_prompt)


def test_comfyui_uploads_the_portrait_and_the_audio_and_binds_the_size(
    http_routes: respx.MockRouter, tmp_path: Path
) -> None:
    speech = tmp_path / "line.mp3"
    speech.write_bytes(silent_wav(1.0))
    driver = ComfyUiTalkingDriver(talking_cfg())
    driver.animate(PORTRAIT, speech, TalkingParams(width=512, height=768, fps=24, seed=4))
    uploads = [c.request for c in http_routes.calls if c.request.url.path == "/upload/image"]
    assert b'filename="lw-portrait.png"' in uploads[0].content
    assert b'filename="lw-speech.mp3"' in uploads[1].content
    posted = json.loads(
        next(c for c in http_routes.calls if c.request.url.path == "/prompt").request.content
    )
    graph = posted["prompt"]
    assert graph["52"]["inputs"]["image"] == "lw-portrait.png"
    assert graph["58"]["inputs"]["audio"] == "lw-speech.mp3"
    assert (graph["93"]["inputs"]["width"], graph["93"]["inputs"]["height"]) == (512, 768)
    assert (graph["82"]["inputs"]["fps"], graph["3"]["inputs"]["seed"]) == (24, 4)
    assert graph["6"]["inputs"]["text"] == "a woman speaks to the camera"


def test_comfyui_talking_config_needs_image_and_audio_bindings() -> None:
    with pytest.raises(ValueError, match="must bind 'audio'"):
        ComfyTalkingConfig.model_validate(talking_cfg(bindings={"image": "52.image"}))
