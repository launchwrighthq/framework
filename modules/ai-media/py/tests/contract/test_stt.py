import sys
import types
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import httpx
import pytest
import respx
from launchwright.ai_media import FakeSttDriver, FasterWhisperDriver, OpenAiCompatibleSttDriver
from launchwright.ai_media.drivers.stt.faster_whisper import FasterWhisperConfig, load_whisper_model
from launchwright.ai_media.testing import STT_CONTRACT, raises
from launchwright.kernel.testing import contract_tests

Recorded = Callable[[str], respx.MockRouter]


@pytest.fixture(autouse=True)
def http_routes(recorded: Recorded) -> respx.MockRouter:
    recorded("stt-openai.json")
    return recorded("stt-local-whisper.json")


def make_openai() -> OpenAiCompatibleSttDriver:
    return OpenAiCompatibleSttDriver(
        {"baseUrl": "https://api.openai.test/v1", "apiKey": "sk-test-not-a-key"}
    )


def make_local_whisper() -> OpenAiCompatibleSttDriver:
    return OpenAiCompatibleSttDriver(
        {"baseUrl": "http://whisper.test:8000/v1", "model": "large-v3", "speakers": True}
    )


@dataclass
class FakeWord:
    word: str
    start: float
    end: float
    probability: float


@dataclass
class FakeSegment:
    id: int
    start: float
    end: float
    text: str
    avg_logprob: float
    no_speech_prob: float
    words: list[FakeWord] | None


@dataclass
class FakeInfo:
    language: str
    duration: float


@dataclass
class FakeWhisperModel:
    """The shape of ``faster_whisper.WhisperModel.transcribe``: a lazy segment list and info."""

    name: str
    calls: list[dict[str, Any]] = field(default_factory=list)

    def transcribe(self, audio: Any, **kwargs: Any) -> tuple[Any, FakeInfo]:
        self.calls.append({"audio": audio, **kwargs})
        with_words = kwargs["word_timestamps"]

        def words(*items: tuple[str, float, float]) -> list[FakeWord] | None:
            return [FakeWord(f" {w}", s, e, 0.9) for w, s, e in items] if with_words else None

        segments = iter(
            [
                FakeSegment(
                    0,
                    0.0,
                    1.0,
                    " Hello there.",
                    -0.2,
                    0.02,
                    words(("Hello", 0.0, 0.5), ("there.", 0.5, 1.0)),
                ),
                FakeSegment(
                    1,
                    1.2,
                    2.0,
                    " Second line.",
                    -0.3,
                    0.03,
                    words(("Second", 1.2, 1.6), ("line.", 1.6, 2.0)),
                ),
            ]
        )
        return segments, FakeInfo(kwargs["language"] or "en", 2.0)


def make_faster_whisper() -> FasterWhisperDriver:
    return FasterWhisperDriver(
        {"model": "small"}, model_factory=lambda name, cfg: FakeWhisperModel(name)
    )


test_fake = contract_tests(STT_CONTRACT, FakeSttDriver)
test_openai = contract_tests(STT_CONTRACT, make_openai)
test_local_whisper = contract_tests(STT_CONTRACT, make_local_whisper)
test_faster_whisper = contract_tests(STT_CONTRACT, make_faster_whisper)


def wav(tmp_path: Path) -> Path:
    path = tmp_path / "speech.wav"
    path.write_bytes(b"RIFF....WAVEfmt ")
    return path


def test_openai_sends_the_model_language_and_word_granularity(
    http_routes: respx.MockRouter, tmp_path: Path
) -> None:
    result = make_openai().transcribe(wav(tmp_path), language="en", words=True)
    request: httpx.Request = http_routes.calls.last.request
    assert request.headers["authorization"] == "Bearer sk-test-not-a-key"
    body = request.content.decode("latin-1")
    for part in (
        'name="model"\r\n\r\nwhisper-1',
        'name="language"\r\n\r\nen',
        'name="response_format"\r\n\r\nverbose_json',
        'name="timestamp_granularities[]"\r\n\r\nword',
        'filename="speech.wav"',
    ):
        assert part in body, part
    assert result.language == "english"
    assert [w.text for w in result.segments[1].words] == ["This", "is", "the", "second", "segment."]
    assert result.speakers is None
    assert result.segments[0].avg_logprob == -0.2183


def test_local_whisper_gives_speakers_per_segment_and_word(tmp_path: Path) -> None:
    result = make_local_whisper().transcribe(wav(tmp_path), words=True)
    assert result.speakers == ("SPEAKER_00", "SPEAKER_01")
    assert [s.speaker for s in result.segments] == ["SPEAKER_00", "SPEAKER_01"]
    assert result.words is not None
    assert result.words[0].probability == 0.97


def test_openai_driver_without_words_refuses_words(tmp_path: Path) -> None:
    driver = OpenAiCompatibleSttDriver({"baseUrl": "https://api.openai.test/v1", "words": False})
    raises("ai-media.capability.missing", lambda: driver.transcribe(wav(tmp_path), words=True))


def test_an_error_status_becomes_http_status_with_a_short_body(
    http_routes: respx.MockRouter, tmp_path: Path
) -> None:
    http_routes.post("http://down.test/v1/audio/transcriptions").respond(
        503, json={"error": {"message": "model is loading"}}
    )
    driver = OpenAiCompatibleSttDriver({"baseUrl": "http://down.test/v1", "apiKey": "sk-x"})
    error = raises("ai-media.http.status", lambda: driver.transcribe(wav(tmp_path)))
    assert error.context["status"] == 503
    assert "model is loading" in error.context["body"]
    assert "sk-x" not in str(error)
    assert "sk-x" not in str(error.context)


def test_a_transport_error_becomes_http_failed(
    http_routes: respx.MockRouter, tmp_path: Path
) -> None:
    http_routes.post("http://gone.test/v1/audio/transcriptions").mock(
        side_effect=httpx.ConnectError("refused")
    )
    driver = OpenAiCompatibleSttDriver({"baseUrl": "http://gone.test/v1"})
    error = raises("ai-media.http.failed", lambda: driver.transcribe(wav(tmp_path)))
    assert isinstance(error.__cause__, httpx.ConnectError)


def test_faster_whisper_loads_each_model_once_and_passes_its_settings(tmp_path: Path) -> None:
    loaded: list[str] = []

    def factory(name: str, cfg: FasterWhisperConfig) -> FakeWhisperModel:
        loaded.append(f"{name}/{cfg.device}/{cfg.compute_type}")
        return FakeWhisperModel(name)

    driver = FasterWhisperDriver(
        {
            "model": "large-v3",
            "device": "cuda",
            "computeType": "float16",
            "beamSize": 2,
            "vadFilter": False,
        },
        model_factory=factory,
    )
    driver.transcribe(wav(tmp_path), language="fr")
    driver.transcribe(wav(tmp_path).read_bytes(), model="small")
    driver.transcribe(wav(tmp_path))
    assert loaded == ["large-v3/cuda/float16", "small/cuda/float16"]
    first = driver.model().calls[0]
    assert first["audio"] == str(tmp_path / "speech.wav")
    assert (first["language"], first["beam_size"], first["vad_filter"]) == ("fr", 2, False)
    assert not isinstance(driver.model("small").calls[0]["audio"], str)


def test_without_the_whisper_extra_the_first_call_names_the_extra(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # A None entry in sys.modules makes the import fail, as when the extra is not installed.
    monkeypatch.setitem(sys.modules, "faster_whisper", None)
    raises(
        "ai-media.extra.missing",
        lambda: load_whisper_model("tiny", FasterWhisperConfig()),
    )


def test_with_the_whisper_extra_the_loader_builds_whisper_model(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    built: list[tuple[str, dict[str, Any]]] = []

    def whisper_model(name: str, **kwargs: Any) -> str:
        built.append((name, kwargs))
        return "the-model"

    module = types.ModuleType("faster_whisper")
    module.WhisperModel = whisper_model  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "faster_whisper", module)
    config = FasterWhisperConfig()
    assert load_whisper_model("tiny", config) == "the-model"
    assert built == [
        (
            "tiny",
            {
                "device": config.device,
                "compute_type": config.compute_type,
                "download_root": config.download_root,
            },
        )
    ]
