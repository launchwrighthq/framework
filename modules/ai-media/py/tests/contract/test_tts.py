import json
from collections.abc import Callable

import pytest
import respx
from launchwright.ai_media import ElevenLabsTtsDriver, FakeTtsDriver, OpenAiCompatibleTtsDriver
from launchwright.ai_media.drivers.tts.fake import silent_wav
from launchwright.ai_media.testing import raises, tts_contract
from launchwright.kernel.testing import contract_tests

Recorded = Callable[[str], respx.MockRouter]
ELEVEN_VOICE = "21m00Tcm4TlvDq8ikWAM"


@pytest.fixture(autouse=True)
def http_routes(recorded: Recorded) -> respx.MockRouter:
    recorded("tts-openai.json")
    return recorded("tts-elevenlabs.json")


def make_openai() -> OpenAiCompatibleTtsDriver:
    return OpenAiCompatibleTtsDriver(
        {"baseUrl": "https://api.openai.test/v1", "apiKey": "sk-test-not-a-key"}
    )


def make_elevenlabs() -> ElevenLabsTtsDriver:
    return ElevenLabsTtsDriver(
        {"apiKey": "el-test-not-a-key", "baseUrl": "https://api.elevenlabs.test/v1"}
    )


test_fake = contract_tests(tts_contract("alloy"), FakeTtsDriver)
test_openai = contract_tests(tts_contract("alloy"), make_openai)
test_elevenlabs = contract_tests(tts_contract(ELEVEN_VOICE), make_elevenlabs)


def test_openai_sends_the_speech_request(http_routes: respx.MockRouter) -> None:
    audio = make_openai().synthesize(
        "Good morning.", voice="nova", language="en", audio_format="wav", options={"speed": 1.1}
    )
    assert audio.startswith(b"ID3")
    body = json.loads(http_routes.calls.last.request.content)
    assert body == {
        "model": "gpt-4o-mini-tts",
        "input": "Good morning.",
        "voice": "nova",
        "response_format": "wav",
        "speed": 1.1,
    }


def test_openai_sends_the_language_when_the_server_takes_it(http_routes: respx.MockRouter) -> None:
    driver = OpenAiCompatibleTtsDriver(
        {"baseUrl": "https://api.openai.test/v1", "sendLanguage": True, "model": "higgs-audio"}
    )
    driver.synthesize("Bonjour.", voice="fr-female-1", language="fr", model="higgs-v2")
    body = json.loads(http_routes.calls.last.request.content)
    assert (body["language"], body["model"]) == ("fr", "higgs-v2")


def test_elevenlabs_sends_the_key_model_language_and_format(http_routes: respx.MockRouter) -> None:
    driver = ElevenLabsTtsDriver(
        {
            "apiKey": "el-test-not-a-key",
            "baseUrl": "https://api.elevenlabs.test/v1",
            "model": "eleven_flash_v2_5",
            "voiceSettings": {"stability": 0.5, "similarity_boost": 0.75},
        }
    )
    driver.synthesize("Hello.", voice=ELEVEN_VOICE, language="en")
    request = http_routes.calls.last.request
    assert request.headers["xi-api-key"] == "el-test-not-a-key"
    assert request.url.params["output_format"] == "mp3_44100_128"
    assert json.loads(request.content) == {
        "text": "Hello.",
        "model_id": "eleven_flash_v2_5",
        "language_code": "en",
        "voice_settings": {"stability": 0.5, "similarity_boost": 0.75},
    }


def test_elevenlabs_clone_uploads_every_sample(http_routes: respx.MockRouter) -> None:
    voice = make_elevenlabs().clone_voice(
        "Narrator", [silent_wav(0.5), silent_wav(0.25)], description="warm"
    )
    assert voice == "VR6AewLTigWG4xSOukaG"
    body = http_routes.calls.last.request.content.decode("latin-1")
    assert body.count('name="files"') == 2
    assert 'name="name"\r\n\r\nNarrator' in body
    assert 'name="description"\r\n\r\nwarm' in body


def test_elevenlabs_needs_an_api_key() -> None:
    with pytest.raises(ValueError, match=r"api_key|apiKey"):
        ElevenLabsTtsDriver({})


def test_elevenlabs_refuses_flac() -> None:
    raises(
        "ai-media.tts.format",
        lambda: make_elevenlabs().synthesize(
            "Hi", voice=ELEVEN_VOICE, language="en", audio_format="flac"
        ),
    )


def test_fake_wav_is_a_real_wav() -> None:
    audio = FakeTtsDriver().synthesize("Hello there.", voice="v", language="en", audio_format="wav")
    assert audio[:4] == b"RIFF"
    assert audio[8:12] == b"WAVE"
