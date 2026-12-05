from pathlib import Path

import pytest
from launchwright.ai_media import (
    AiMedia,
    FakeImageDriver,
    FakeSttDriver,
    FakeTtsDriver,
    ImageParams,
    ModelChoice,
    ModelTable,
    TtsRegistry,
)
from launchwright.ai_media.testing import raises

FIXTURES = Path(__file__).resolve().parents[4] / "fixtures"
TABLE = FIXTURES / "models.toml"


def test_load_reads_roles_in_table_order_with_options() -> None:
    table = ModelTable.load(TABLE)
    assert [c.role for c in table.entries("tts")] == ["studio", "local-es", "any"]
    stt = table.get("stt")
    assert (stt.driver, stt.model, dict(stt.options)) == ("fake", "large-v3", {"beam_size": 3})
    assert table.get("tts", "studio").languages == ("en", "fr")
    assert table.find("video") is None
    error = raises("ai-media.model.unknown", lambda: table.get("stt", "slow"))
    assert error.context["known"] == ["default", "fast"]


def test_a_bad_table_names_the_path_of_the_bad_key(tmp_path: Path) -> None:
    error = raises(
        "ai-media.models.invalid",
        lambda: ModelTable.from_mapping({"stt": {"default": {"model": "x"}}}),
    )
    assert error.context["path"] == "stt.default.driver"
    raises("ai-media.models.invalid", lambda: ModelTable.from_mapping({"music": {}}))
    bad = tmp_path / "models.toml"
    bad.write_text("[stt.default\n")
    raises("ai-media.models.invalid", lambda: ModelTable.load(bad))
    raises("ai-media.models.invalid", lambda: ModelTable.load(tmp_path / "none.toml"))


def test_merged_replaces_a_role_of_the_same_name() -> None:
    base = ModelTable.load(TABLE)
    other = ModelTable([ModelChoice("stt", "default", "openai-compatible", "whisper-1")])
    merged = base.merged(other)
    assert merged.get("stt").driver == "openai-compatible"
    assert merged.get("stt", "fast").model == "small"


def test_tts_registry_resolves_by_language_and_engine() -> None:
    registry = TtsRegistry(ModelTable.load(TABLE).entries("tts"))
    assert ("fr", "studio") in registry.pairs()
    assert ("*", "any") in registry.pairs()
    assert registry.resolve("fr-FR").role == "studio"
    assert registry.resolve("es").role == "local-es"
    assert registry.resolve("de").role == "any"
    assert registry.resolve("en", "any").role == "any"
    error = raises("ai-media.tts.no_engine", lambda: registry.resolve("de", "studio"))
    assert error.context["engine"] == "studio"
    raises("ai-media.tts.no_engine", lambda: TtsRegistry().resolve("en"))


def media() -> AiMedia:
    return AiMedia({"modelsFile": str(TABLE), "image": {"drivers": {"fake": {}}}})


def test_transcribe_uses_the_driver_and_model_of_the_role(tmp_path: Path) -> None:
    m = media()
    audio = tmp_path / "a.wav"
    audio.write_bytes(b"RIFF")
    m.transcribe(audio, language="de")
    m.transcribe(audio, role="fast")
    fake = m.stt.driver("fake")
    assert isinstance(fake, FakeSttDriver)
    assert [(c["language"], c["model"]) for c in fake.calls] == [
        ("de", "large-v3"),
        (None, "small"),
    ]
    raises("ai-media.model.unknown", lambda: m.transcribe(audio, role="slow"))


def test_synthesize_takes_the_voice_of_the_engine_unless_the_caller_names_one() -> None:
    m = media()
    m.synthesize("Bonjour", language="fr")
    m.synthesize("Hola", language="es", voice="5")
    fake = m.tts.driver("fake")
    assert isinstance(fake, FakeTtsDriver)
    assert [(c["voice"], c["model"]) for c in fake.calls] == [
        ("studio-voice", "eleven_multilingual_v2"),
        ("5", "piper-es"),
    ]


def test_synthesize_without_tts_roles_uses_the_default_driver() -> None:
    m = AiMedia({"tts": {"default": "fake"}})
    assert m.synthesize("Hi", language="en", voice="alloy")
    raises("ai-media.input.empty", lambda: m.synthesize("Hi", language="en"))
    raises("ai-media.tts.no_engine", lambda: m.synthesize("Hi", language="en", engine="x"))


def test_image_role_options_fill_params_and_extra() -> None:
    m = media()
    m.generate_image("a fox", ImageParams(width=512, height=512, steps=9))
    m.generate_image("a fox")
    fake = m.image.driver("fake")
    assert isinstance(fake, FakeImageDriver)
    first, second = (c["params"] for c in fake.calls)
    assert (first.model, first.steps, dict(first.extra)) == (
        "flux1-schnell",
        9,
        {"lora": "film-grain"},
    )
    assert second.steps == 4


def test_moderate_uses_the_guard_role() -> None:
    assert not media().moderate("I will hurt you").allowed


def test_a_kind_without_a_default_refuses_a_call_without_a_driver_name() -> None:
    m = AiMedia({})
    error = raises("ai-media.kind.unconfigured", lambda: m.video.driver())
    assert error.context["key"] == "ai-media.video.default"
    assert m.video.driver("fake").name == "fake"
    m.check_drivers()


def test_the_default_role_sets_the_default_driver() -> None:
    m = AiMedia({"models": {"stt": {"default": {"driver": "fake"}}}})
    assert m.stt.driver().name == "fake"


@pytest.mark.parametrize("kind", ["ffmpeg", "stt", "tts", "image", "video", "guard"])
def test_every_kind_has_a_fake_driver(kind: str) -> None:
    m = AiMedia({kind: {"default": "fake"}})
    assert m.managers()[kind].driver().name == "fake"
