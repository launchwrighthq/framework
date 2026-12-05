import json
from collections.abc import Callable
from pathlib import Path

import pytest
import respx
from launchwright.ai_media import ComfyUiTalkingDriver
from launchwright.ai_media.drivers.talking.comfyui import ComfyTalkingConfig
from launchwright.ai_media.drivers.tts.fake import silent_wav
from launchwright.ai_media.testing import PORTRAIT

Recorded = Callable[[str], respx.MockRouter]
FIXTURES = Path(__file__).resolve().parents[5] / "fixtures"
BASE = "http://comfy-talk.test:8188"
CONFIG = {
    "baseUrl": BASE,
    "graph": str(FIXTURES / "comfyui" / "wan-talking.json"),
    "bindings": {"image": "52.image", "audio": "58.audio"},
    "pollSeconds": 0,
}
#: The file name that the LoadAudio node of a product graph reads.
FIXED_NAME = "speech-input.wav"


def test_uploads_the_speech_under_the_configured_name(recorded: Recorded, tmp_path: Path) -> None:
    routes = recorded("comfyui-talking.json")
    upload = routes.post(
        f"{BASE}/upload/image", content__contains=f'filename="{FIXED_NAME}"'
    ).respond(200, json={"name": FIXED_NAME, "subfolder": "", "type": "input"})
    speech = tmp_path / "line.mp3"
    speech.write_bytes(silent_wav(1.0))
    driver = ComfyUiTalkingDriver({**CONFIG, "speechUpload": FIXED_NAME})
    driver.animate(PORTRAIT, speech)
    assert upload.call_count == 1
    posted = json.loads(
        next(c for c in routes.calls if c.request.url.path == "/prompt").request.content
    )
    assert posted["prompt"]["58"]["inputs"]["audio"] == FIXED_NAME


def test_names_the_speech_upload_by_its_suffix_without_the_key(
    recorded: Recorded, tmp_path: Path
) -> None:
    routes = recorded("comfyui-talking.json")
    speech = tmp_path / "line.mp3"
    speech.write_bytes(silent_wav(1.0))
    ComfyUiTalkingDriver(CONFIG).animate(PORTRAIT, speech)
    uploads = [c.request for c in routes.calls if c.request.url.path == "/upload/image"]
    assert b'filename="lw-speech.mp3"' in uploads[1].content


def test_config_refuses_an_empty_speech_upload_name() -> None:
    with pytest.raises(ValueError, match="speechUpload"):
        ComfyTalkingConfig.model_validate({**CONFIG, "speechUpload": ""})
