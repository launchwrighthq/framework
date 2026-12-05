from pathlib import Path
from typing import Any

import pytest
from launchwright.ai_media import AiMedia, AiMediaProvider, FakeSttDriver
from launchwright.ai_media.provider import media_ledger
from launchwright.ai_media.services.ledger import MediaLedger
from launchwright.kernel import BootError, Settings, make_container
from launchwright.llm import PostgresLedger

FIXTURES = Path(__file__).resolve().parents[3] / "fixtures"


def boot_error(section: dict[str, Any]) -> BootError:
    with pytest.raises(BootError) as info:
        make_container([AiMediaProvider()], {"ai-media": section}, env_file=".env.local")
    return info.value


async def test_provider_binds_ai_media_with_the_configured_drivers(tmp_path: Path) -> None:
    container = make_container(
        [AiMediaProvider()],
        {"ai-media": {"stt": {"default": "fake"}, "modelsFile": str(FIXTURES / "models.toml")}},
    )
    media = await container.get(AiMedia)
    assert isinstance(media.stt.driver(), FakeSttDriver)
    audio = tmp_path / "a.wav"
    audio.write_bytes(b"RIFF")
    assert media.transcribe(audio).text
    assert media.synthesize("Hello", language="en")
    await container.close()


def test_boot_names_a_missing_driver_key() -> None:
    error = boot_error({"stt": {"default": "openai-compatible"}})
    assert error.key == "ai-media.stt.drivers.openai-compatible.baseUrl"
    assert error.module == "ai-media"
    assert error.env_file == ".env.local"
    assert "ai-media.stt.drivers.openai-compatible.baseUrl" in str(error)


def test_boot_names_a_missing_key_of_a_driver_that_only_the_model_table_names() -> None:
    error = boot_error({"models": {"tts": {"studio": {"driver": "elevenlabs"}}}})
    assert error.key == "ai-media.tts.drivers.elevenlabs.apiKey"


def test_boot_names_an_unknown_default_and_an_unknown_table_driver() -> None:
    assert boot_error({"guard": {"default": "llamaguard"}}).key == "ai-media.guard.default"
    error = boot_error(
        {"stt": {"default": "fake"}, "models": {"stt": {"fast": {"driver": "nemo"}}}}
    )
    assert error.key == "ai-media.models.stt.fast.driver"


async def test_a_model_role_that_picks_whisperx_boots() -> None:
    roles = {"stt": {"default": {"driver": "whisperx", "model": "large-v3"}}}
    container = make_container([AiMediaProvider()], {"ai-media": {"models": roles}})
    media = await container.get(AiMedia)
    assert media.stt.driver().name == "whisperx"
    await container.close()


def test_boot_names_the_token_of_whisperx_speakers() -> None:
    error = boot_error({"stt": {"default": "whisperx", "drivers": {"whisperx": {"diarize": True}}}})
    assert error.key == "ai-media.stt.drivers.whisperx.hfToken"


def test_boot_names_a_table_role_without_a_driver_and_an_unknown_kind() -> None:
    assert (
        boot_error({"models": {"image": {"default": {"model": "x"}}}}).key
        == "ai-media.models.image.default.driver"
    )
    assert boot_error({"music": {}}).key == "ai-media.music"


def test_boot_names_a_bad_models_file(tmp_path: Path) -> None:
    bad = tmp_path / "models.toml"
    bad.write_text("[stt.default]\nmodel = 'x'\n")
    error = boot_error({"modelsFile": str(bad)})
    assert error.key == "ai-media.modelsFile"
    assert "stt.default.driver" in str(error)


def test_boot_names_an_ffmpeg_binary_that_does_not_exist() -> None:
    error = boot_error(
        {"ffmpeg": {"default": "ffmpeg", "drivers": {"ffmpeg": {"binary": "/nonexistent/ffmpeg"}}}}
    )
    assert error.key == "ai-media.ffmpeg.drivers.ffmpeg.binary"


def test_boot_names_a_comfyui_graph_file_that_does_not_exist(tmp_path: Path) -> None:
    error = boot_error(
        {
            "image": {
                "default": "comfyui",
                "drivers": {
                    "comfyui": {
                        "baseUrl": "http://comfy.test:8188",
                        "graph": str(tmp_path / "none.json"),
                        "bindings": {"prompt": "6.text"},
                    }
                },
            }
        }
    )
    assert error.key == "ai-media.image.drivers.comfyui.graph"


def test_an_empty_section_boots() -> None:
    make_container([AiMediaProvider()], {})


def test_boot_names_a_missing_binding_of_the_new_kinds_and_a_bad_served_key() -> None:
    edit = {"baseUrl": "http://comfy.test", "graph": {}, "bindings": {"prompt": "1.text"}}
    error = boot_error({"image_edit": {"default": "comfyui", "drivers": {"comfyui": edit}}})
    assert error.key is not None
    assert error.key.startswith("ai-media.image_edit.drivers.comfyui")
    assert "must bind 'image'" in str(error)
    served = boot_error({"served": {"chat": {"model": "m", "port": 0}}})
    assert served.key == "ai-media.served.chat.port"


async def test_provider_binds_the_image_edit_and_talking_fakes() -> None:
    section = {"image_edit": {"default": "fake"}, "talking": {"default": "fake"}}
    container = make_container([AiMediaProvider()], {"ai-media": section})
    media = await container.get(AiMedia)
    assert media.image_edit.driver().name == "fake"
    assert media.talking.driver().name == "fake"
    await container.close()


def test_media_ledger_is_off_without_an_llm_section() -> None:
    assert media_ledger(Settings({"db": {"url": "postgresql://db.test/app"}})) is None


def test_media_ledger_follows_the_llm_ledger_switch() -> None:
    url = {"db": {"url": "postgresql://db.test/app", "tables": {"llm": {"calls": "x_calls"}}}}
    on = media_ledger(Settings({**url, "llm": {}}))
    assert isinstance(on, MediaLedger)
    assert isinstance(on.sink, PostgresLedger)
    assert on.sink.table == "x_calls"
    assert media_ledger(Settings({**url, "llm": {"ledger": {"enabled": False}}})) is None
    assert media_ledger(Settings({"llm": {}})) is None
