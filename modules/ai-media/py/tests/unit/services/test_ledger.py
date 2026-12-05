from datetime import datetime
from decimal import Decimal
from pathlib import Path

import pytest
from launchwright.ai_media import AiMedia, ImageParams
from launchwright.ai_media.services.ledger import MediaLedger
from launchwright.ai_media.testing import raises
from launchwright.llm import LedgerRow, MemoryLedger, Price
from launchwright.testing import FakeClock

SECTION = {
    "stt": {"default": "fake"},
    "tts": {"default": "fake"},
    "image": {"default": "fake"},
}


async def per_minute(driver: str, model: str, at: datetime) -> Price | None:
    return Price(driver, model, at, usd_per_minute=Decimal("0.006"), usd_per_image=Decimal("0.04"))


class BrokenSink:
    async def record(self, row: LedgerRow) -> None:
        raise ConnectionError("the database is down")


def media_with(sink: MemoryLedger | BrokenSink) -> AiMedia:
    clock = FakeClock()
    return AiMedia(SECTION, ledger=MediaLedger(sink, per_minute, clock=clock))


def wav(tmp_path: Path) -> Path:
    path = tmp_path / "a.wav"
    path.write_bytes(b"RIFF")
    return path


def test_transcribe_writes_an_stt_row_with_the_audio_and_its_cost(tmp_path: Path) -> None:
    sink = MemoryLedger()
    transcript = media_with(sink).transcribe(wav(tmp_path))
    [row] = sink.rows
    assert transcript.duration is not None
    audio_ms = round(transcript.duration * 1000)
    assert (row.task, row.modality, row.profile, row.driver) == (
        "ai-media.stt.default",
        "stt",
        "default",
        "fake",
    )
    assert (row.status, row.audio_ms, row.response_chars) == ("ok", audio_ms, len(transcript.text))
    assert row.cost_usd == (Decimal(audio_ms) * Decimal("0.006") / 60_000).quantize(
        Decimal("0.000000001")
    )


def test_synthesize_writes_a_tts_row_with_the_text_length() -> None:
    sink = MemoryLedger()
    media_with(sink).synthesize("Hello there.", language="en", voice="alloy")
    [row] = sink.rows
    assert (row.modality, row.request_chars, row.status) == ("tts", len("Hello there."), "ok")


def test_generate_image_writes_one_image_and_its_cost() -> None:
    sink = MemoryLedger()
    media_with(sink).generate_image("a red fox", ImageParams(width=64, height=64))
    [row] = sink.rows
    assert (row.modality, row.images, row.cost_usd) == ("image", 1, Decimal("0.040000000"))


def test_a_failed_call_writes_an_error_row_and_raises() -> None:
    sink = MemoryLedger()
    media = media_with(sink)
    raises("ai-media.input.empty", lambda: media.generate_image("  "))
    [row] = sink.rows
    assert (row.status, row.error_kind, row.cost_usd) == ("error", "ai-media.input.empty", None)


def test_a_lost_row_is_logged_and_the_result_stands(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    transcript = media_with(BrokenSink()).transcribe(wav(tmp_path))
    assert transcript.text
    assert "ai-media ledger write failed" in caplog.text
