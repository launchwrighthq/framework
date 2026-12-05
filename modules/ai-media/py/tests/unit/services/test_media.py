from typing import Any

from launchwright.ai_media import (
    AiMedia,
    FakeImageEditDriver,
    FakeTalkingDriver,
    ImageEditParams,
    TalkingParams,
)
from launchwright.ai_media.drivers.tts.fake import silent_wav
from launchwright.ai_media.drivers.video.contract import is_mp4
from launchwright.ai_media.testing import EDIT_PROMPT, PORTRAIT, SOURCE

ROLES: dict[str, Any] = {
    "image_edit": {
        "default": {"driver": "fake", "model": "qwen-image-edit", "extra": {"steps": 8}}
    },
    "talking": {"lipsync": {"driver": "fake", "model": "wan2.2-s2v", "extra": {"fps": 16}}},
}


def test_edit_image_fills_the_params_from_the_role() -> None:
    media = AiMedia({"models": ROLES})
    png = media.edit_image(SOURCE, EDIT_PROMPT, ImageEditParams(seed=3))
    assert png.startswith(b"\x89PNG")
    driver = media.image_edit.driver()
    assert isinstance(driver, FakeImageEditDriver)
    params = driver.calls[0]["params"]
    assert (params.model, params.steps, params.seed) == ("qwen-image-edit", 8, 3)


def test_animate_talking_takes_a_named_role_and_keeps_a_caller_value() -> None:
    media = AiMedia({"talking": {"default": "fake"}, "models": ROLES})
    video = media.animate_talking(PORTRAIT, silent_wav(1.0), TalkingParams(fps=30), role="lipsync")
    assert is_mp4(video)
    driver = media.talking.driver("fake")
    assert isinstance(driver, FakeTalkingDriver)
    assert (driver.calls[0]["params"].model, driver.calls[0]["params"].fps) == ("wan2.2-s2v", 30)
    media.animate_talking(PORTRAIT, silent_wav(1.0), TalkingParams(seed=1))
    assert driver.calls[1]["params"].model is None
