import sys
from pathlib import Path
from typing import Any

import pytest
from launchwright.ai_media.drivers.stt.whisperx import WhisperXDriver, load_whisperx
from launchwright.ai_media.testing import STT_CONTRACT, raises
from launchwright.kernel import BootError, Manager
from launchwright.kernel.testing import contract_tests


def wav(tmp_path: Path) -> Path:
    path = tmp_path / "speech.wav"
    path.write_bytes(b"RIFF....WAVEfmt ")
    return path


class FakeWhisperXModel:
    """The shape of the ASR model of ``whisperx.load_model``: a dict with segments."""

    def __init__(self, calls: list[dict[str, Any]]) -> None:
        self.calls = calls

    def transcribe(self, audio: Any, **kwargs: Any) -> dict[str, Any]:
        self.calls.append({"transcribe": len(audio), **kwargs})
        return {
            "language": kwargs.get("language") or "en",
            "segments": [
                {"start": 0.0, "end": 1.0, "text": " Hello there."},
                {"start": 1.2, "end": 2.4, "text": " Call 911 now."},
            ],
        }


class FakeDiarizer:
    def __init__(self, calls: list[dict[str, Any]], **kwargs: Any) -> None:
        calls.append({"diarizer": kwargs})
        self.calls = calls

    def __call__(self, audio: Any, **kwargs: Any) -> list[tuple[float, float, str]]:
        self.calls.append({"diarize": kwargs})
        return [(0.0, 1.1, "SPEAKER_00"), (1.1, 3.0, "SPEAKER_01")]


class FakeWhisperX:
    """The functions of the ``whisperx`` module that the driver calls, with no model inside."""

    def __init__(self) -> None:
        self.calls: list[dict[str, Any]] = []
        calls = self.calls

        class Diarize:
            @staticmethod
            def DiarizationPipeline(**kwargs: Any) -> FakeDiarizer:
                return FakeDiarizer(calls, **kwargs)

        self.diarize = Diarize

    def load_audio(self, path: str) -> list[float]:
        self.calls.append({"load_audio": Path(path).read_bytes()[:4]})
        return [0.0] * 16000 * 3

    def load_model(self, name: str, device: str, **kwargs: Any) -> FakeWhisperXModel:
        self.calls.append({"load_model": name, "device": device, **kwargs})
        return FakeWhisperXModel(self.calls)

    def load_align_model(self, *, language_code: str, device: str) -> tuple[str, dict[str, str]]:
        self.calls.append({"load_align_model": language_code})
        return "aligner", {"language": language_code}

    def align(self, segments: list[dict[str, Any]], *args: Any, **kwargs: Any) -> dict[str, Any]:
        out = []
        for s in segments:
            tokens = s["text"].split()
            step = (s["end"] - s["start"]) / len(tokens)
            words: list[dict[str, Any]] = []
            for i, token in enumerate(tokens):
                if token.isdigit():
                    words.append({"word": token})
                else:
                    start = s["start"] + i * step
                    words.append({"word": token, "start": start, "end": start + step, "score": 0.8})
            out.append({**s, "words": words})
        return {"segments": out}

    def assign_word_speakers(self, turns: Any, result: dict[str, Any]) -> dict[str, Any]:
        def who(t: float) -> str:
            return next(label for a, b, label in turns if a <= t < b)

        segments = []
        for s in result["segments"]:
            words = [{**w, "speaker": who(w.get("start", s["start"]))} for w in s["words"]]
            segments.append({**s, "speaker": who(s["start"]), "words": words})
        return {"segments": segments}


def make_whisperx(
    cfg: dict[str, Any] | None = None, fake: FakeWhisperX | None = None
) -> WhisperXDriver:
    backend = fake or FakeWhisperX()
    return WhisperXDriver(cfg or {"device": "cpu"}, backend=lambda: backend)


test_whisperx = contract_tests(STT_CONTRACT, make_whisperx)
test_whisperx_speakers = contract_tests(
    STT_CONTRACT, lambda: make_whisperx({"diarize": True, "hfToken": "hf_test_not_a_token"})
)


def test_whisperx_aligns_words_fills_untimed_tokens_and_labels_speakers(tmp_path: Path) -> None:
    fake = FakeWhisperX()
    cfg = {"device": "cpu", "computeType": "int8", "diarize": True, "hfToken": "hf_x"}
    driver = make_whisperx({**cfg, "maxSpeakers": 2}, fake)
    result = driver.transcribe(wav(tmp_path).read_bytes(), language="en", words=True)
    assert result.text == "Hello there. Call 911 now."
    assert result.speakers == ("SPEAKER_00", "SPEAKER_01")
    assert [s.speaker for s in result.segments] == ["SPEAKER_00", "SPEAKER_01"]
    number = result.segments[1].words[1]
    assert number.text == "911"
    assert number.probability is None
    assert number.start == number.end == result.segments[1].words[0].end
    assert result.duration == 3.0
    loaded = {"load_model": "large-v3", "device": "cpu", "compute_type": "int8"}
    assert {**loaded, "language": "en", "download_root": None} in fake.calls
    assert {"diarizer": {"use_auth_token": "hf_x", "device": "cpu"}} in fake.calls
    assert {"diarize": {"max_speakers": 2}} in fake.calls
    assert {"load_audio": b"RIFF"} in fake.calls


def test_whisperx_without_words_or_speakers_skips_the_aligner(tmp_path: Path) -> None:
    fake = FakeWhisperX()
    result = make_whisperx(None, fake).transcribe(wav(tmp_path))
    assert result.speakers is None
    assert result.words is None
    assert not [c for c in fake.calls if "load_align_model" in c]


def test_whisperx_diarize_without_a_token_names_the_config_entry() -> None:
    class Stt(Manager[WhisperXDriver]):
        kind = "ai-media.stt"
        drivers = {"whisperx": WhisperXDriver}  # noqa: RUF012

    with pytest.raises(BootError) as info:
        Stt({"default": "whisperx", "drivers": {"whisperx": {"diarize": True}}}).check_drivers()
    assert info.value.key == "ai-media.stt.drivers.whisperx.hfToken"


def test_without_whisperx_the_first_call_names_the_package(monkeypatch: pytest.MonkeyPatch) -> None:
    # A None entry in sys.modules makes the import fail, as when the package is not installed.
    monkeypatch.setitem(sys.modules, "whisperx", None)
    raises("ai-media.extra.missing", load_whisperx)
