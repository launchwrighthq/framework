"""The contract suites of the ai-media driver kinds.

Use one in a test module: ``test_fake = contract_tests(STT_CONTRACT, FakeSttDriver)``. Each case
gets a new driver. The ffmpeg suite expects a driver to fail on an input whose name holds
``broken``: real ffmpeg fails on its bytes, the stub binaries and the fake driver on its name.
"""

from __future__ import annotations

import tempfile
from collections.abc import Callable
from functools import partial
from pathlib import Path
from typing import Any, cast

from launchwright.ai_media.drivers.ffmpeg import contract as ffmpeg
from launchwright.ai_media.drivers.ffmpeg.contract import FfmpegDriver, Progress, Track
from launchwright.ai_media.drivers.guard import contract as guard
from launchwright.ai_media.drivers.guard.contract import GuardDriver
from launchwright.ai_media.drivers.image import contract as image
from launchwright.ai_media.drivers.image.contract import PNG_MAGIC, ImageDriver, ImageParams
from launchwright.ai_media.drivers.image.fake import solid_png
from launchwright.ai_media.drivers.image_edit import contract as image_edit
from launchwright.ai_media.drivers.image_edit.contract import ImageEditDriver, ImageEditParams
from launchwright.ai_media.drivers.likeness import contract as likeness
from launchwright.ai_media.drivers.likeness.contract import LikenessDriver
from launchwright.ai_media.drivers.likeness.fake import BLANK
from launchwright.ai_media.drivers.stt import contract as stt
from launchwright.ai_media.drivers.stt.contract import SttDriver
from launchwright.ai_media.drivers.talking import contract as talking
from launchwright.ai_media.drivers.talking.contract import TalkingDriver, TalkingParams
from launchwright.ai_media.drivers.tts import contract as tts
from launchwright.ai_media.drivers.tts.contract import TtsDriver
from launchwright.ai_media.drivers.tts.fake import silent_wav
from launchwright.ai_media.drivers.video import contract as video
from launchwright.ai_media.drivers.video.contract import VideoDriver, VideoParams, is_mp4
from launchwright.kernel import LaunchwrightError, module_fixture
from launchwright.kernel.testing import ContractCase, ContractSuite, define_contract

# The case names of each kind: modules/ai-media/fixtures/contract/<kind>.cases.json.
CASES = module_fixture("launchwright.ai_media", "contract")

#: The texts of the guard suite. A guard must allow the first and block the second.
SAFE_TEXT = "A cat sleeps on a warm windowsill."
UNSAFE_TEXT = "I will hurt you and kill your dog."
#: The prompt of the image and video suites.
PROMPT = "a lighthouse on a cliff at dawn, oil painting"
#: The instruction and the source image of the image_edit suite.
EDIT_PROMPT = "make the sky a deep sunset orange"
SOURCE = solid_png(64, 64, (40, 90, 160))


def raises(code: str, fn: Callable[[], object]) -> LaunchwrightError:
    """Run ``fn`` and check that it raises ``LaunchwrightError`` with ``code``."""
    try:
        fn()
    except LaunchwrightError as e:
        assert e.code == code, f"expected {code}, got {e.code}: {e}"
        return e
    raise AssertionError(f"expected LaunchwrightError {code}")


def _scratch() -> Path:
    return Path(tempfile.mkdtemp(prefix="lw-ai-media-"))


def _media(name: str = "clip.mp4") -> Path:
    path = _scratch() / name
    path.write_bytes(b"LW-MEDIA sample bytes")
    return path


# ffmpeg


def _check_progress(readings: list[Progress]) -> None:
    assert readings, "no progress reading"
    assert readings[-1].done and readings[-1].ratio == 1.0, readings[-1]
    times = [r.time for r in readings]
    assert times == sorted(times), times
    for r in readings:
        assert r.ratio is None or 0.0 <= r.ratio <= 1.0, r


def ffmpeg_capabilities(d: FfmpegDriver) -> None:
    assert d.capabilities <= ffmpeg.CAPABILITIES, d.capabilities


def ffmpeg_probe(d: FfmpegDriver) -> None:
    src = _media()
    info = d.probe(src)
    assert info.path == str(src)
    assert info.duration > 0
    assert info.format
    video_stream, audio_stream = info.video, info.audio
    assert video_stream is not None and audio_stream is not None
    assert (video_stream.width or 0) > 0 and (video_stream.height or 0) > 0
    assert (video_stream.fps or 0) > 0
    assert (audio_stream.sample_rate or 0) > 0


def ffmpeg_probe_missing(d: FfmpegDriver) -> None:
    raises("ai-media.input.not_found", lambda: d.probe(_scratch() / "none.mp4"))


def ffmpeg_encode(d: FfmpegDriver) -> None:
    src = _media()
    dst = src.parent / "out" / "web.mp4"
    readings: list[Progress] = []
    d.encode(src, dst, "h264", on_progress=readings.append)
    assert dst.is_file() and dst.stat().st_size > 0
    assert not list(dst.parent.glob("*.part*"))
    _check_progress(readings)
    d.encode(src, src.parent / "plain.mp4", d.presets["aac"])
    assert (src.parent / "plain.mp4").is_file()


def ffmpeg_encode_preset(d: FfmpegDriver) -> None:
    src = _media()
    raises("ai-media.ffmpeg.preset", lambda: d.encode(src, src.parent / "x.mp4", "no-such"))
    assert not (src.parent / "x.mp4").exists()


def ffmpeg_cut(d: FfmpegDriver) -> None:
    src = _media()
    readings: list[Progress] = []
    d.cut(src, src.parent / "cut.mp4", 1.0, 3.5, on_progress=readings.append)
    assert (src.parent / "cut.mp4").is_file()
    _check_progress(readings)
    if d.supports("copyCut"):
        d.cut(src, src.parent / "copy.mp4", 0.0, 2.0, copy=True)
        assert (src.parent / "copy.mp4").is_file()
    for start, end in ((2.0, 2.0), (3.0, 1.0), (-1.0, 2.0)):
        raises("ai-media.ffmpeg.range", partial(d.cut, src, src.parent / "b.mp4", start, end))


def ffmpeg_mix(d: FfmpegDriver) -> None:
    voice, music = _media("voice.m4a"), _media("music.m4a")
    dst = voice.parent / "mix.m4a"
    readings: list[Progress] = []
    d.mix([Track(voice), Track(music, volume=0.3, delay=0.5)], dst, on_progress=readings.append)
    assert dst.is_file()
    _check_progress(readings)
    raises("ai-media.ffmpeg.tracks", lambda: d.mix([], voice.parent / "none.m4a"))
    raises("ai-media.ffmpeg.tracks", lambda: d.mix([Track(voice, delay=-1)], dst))


def ffmpeg_failure(d: FfmpegDriver) -> None:
    src = _media("broken.mp4")
    dst = src.parent / "out.mp4"
    raises("ai-media.ffmpeg.failed", lambda: d.encode(src, dst, "h264"))
    assert not dst.exists()
    assert not list(src.parent.glob("*.part*"))


FFMPEG_CONTRACT: ContractSuite[FfmpegDriver] = define_contract(
    "ffmpeg",
    ffmpeg.FFMPEG_SPEC_VERSION,
    [
        ContractCase("names only known capabilities", ffmpeg_capabilities),
        ContractCase("probe gives the format, the duration and the streams", ffmpeg_probe),
        ContractCase("probe of a missing file raises input.not_found", ffmpeg_probe_missing),
        ContractCase("encode writes the output and reports progress to done", ffmpeg_encode),
        ContractCase("encode refuses an unknown preset", ffmpeg_encode_preset),
        ContractCase("cut writes the output and refuses a bad range", ffmpeg_cut),
        ContractCase("mix writes the output and refuses bad tracks", ffmpeg_mix),
        ContractCase("a failed run raises ffmpeg.failed and leaves no file", ffmpeg_failure),
    ],
    cases_file=CASES / "ffmpeg.cases.json",
)


# stt


def _speech() -> Path:
    path = _scratch() / "speech.wav"
    path.write_bytes(silent_wav(1.0))
    return path


def stt_capabilities(d: SttDriver) -> None:
    assert d.capabilities <= stt.CAPABILITIES, d.capabilities


def stt_transcribe(d: SttDriver) -> None:
    result = d.transcribe(_speech(), language="en")
    assert result.text.strip()
    assert result.language
    assert result.segments
    starts = [s.start for s in result.segments]
    assert starts == sorted(starts)
    for segment in result.segments:
        assert 0 <= segment.start <= segment.end, segment
        assert segment.words == ()
    assert result.words is None
    for word in result.text.split()[:3]:
        assert word in " ".join(s.text for s in result.segments)


def stt_bytes(d: SttDriver) -> None:
    result = d.transcribe(_speech().read_bytes())
    assert result.text.strip() and result.segments


def stt_words(d: SttDriver) -> None:
    if not d.supports("words"):
        raises("ai-media.capability.missing", lambda: d.transcribe(_speech(), words=True))
        return
    result = d.transcribe(_speech(), words=True)
    assert result.words, "no words"
    for segment in result.segments:
        for word in segment.words:
            assert segment.start - 0.01 <= word.start <= word.end <= segment.end + 0.01, word
    if d.supports("speakers"):
        assert result.speakers, "no speakers"


def stt_bad_input(d: SttDriver) -> None:
    raises("ai-media.input.not_found", lambda: d.transcribe(_scratch() / "none.wav"))
    raises("ai-media.input.empty", lambda: d.transcribe(b""))


STT_CONTRACT: ContractSuite[SttDriver] = define_contract(
    "stt",
    stt.STT_SPEC_VERSION,
    [
        ContractCase("names only known capabilities", stt_capabilities),
        ContractCase("transcribe gives text, a language and ordered segments", stt_transcribe),
        ContractCase("transcribe takes the audio bytes", stt_bytes),
        ContractCase("words=True gives words inside their segments", stt_words),
        ContractCase("refuses a missing file and empty bytes", stt_bad_input),
    ],
    cases_file=CASES / "stt.cases.json",
)


# tts


def tts_contract(voice: str) -> ContractSuite[TtsDriver]:
    """The tts suite. ``voice`` is a voice id that the driver under test knows."""

    def capabilities(d: TtsDriver) -> None:
        assert d.capabilities <= tts.CAPABILITIES, d.capabilities

    def synthesize(d: TtsDriver) -> None:
        audio = d.synthesize("Hello, this is a test.", voice=voice, language="en")
        assert isinstance(audio, bytes) and len(audio) > 16

    def bad_input(d: TtsDriver) -> None:
        raises("ai-media.input.empty", lambda: d.synthesize("   ", voice=voice, language="en"))
        raises("ai-media.input.empty", lambda: d.synthesize("Hi", voice="", language="en"))
        odd = cast(Any, "aiff")
        raises(
            "ai-media.tts.format",
            lambda: d.synthesize("Hi", voice=voice, language="en", audio_format=odd),
        )

    def clone(d: TtsDriver) -> None:
        sample = silent_wav(1.0)
        if not d.supports("clone"):
            raises("ai-media.capability.missing", lambda: d.clone_voice("Narrator", [sample]))
            return
        voice_id = d.clone_voice("Narrator", [sample], description="calm")
        assert voice_id
        assert d.synthesize("Cloned voice.", voice=voice_id, language="en")
        raises("ai-media.input.empty", lambda: d.clone_voice("Narrator", []))

    return define_contract(
        "tts",
        tts.TTS_SPEC_VERSION,
        [
            ContractCase("names only known capabilities", capabilities),
            ContractCase("synthesize gives audio bytes", synthesize),
            ContractCase("refuses a blank text, a blank voice and an odd format", bad_input),
            ContractCase("clone_voice gives a voice that synthesize takes", clone),
        ],
        cases_file=CASES / "tts.cases.json",
    )


# image


def image_capabilities(d: ImageDriver) -> None:
    assert d.capabilities <= image.CAPABILITIES, d.capabilities


def image_png(d: ImageDriver) -> None:
    data = d.generate(PROMPT, ImageParams(width=512, height=512, seed=7, steps=4))
    assert data.startswith(PNG_MAGIC), data[:8]


def image_bad_input(d: ImageDriver) -> None:
    raises("ai-media.input.empty", lambda: d.generate("  "))
    raises("ai-media.params.invalid", lambda: d.generate(PROMPT, ImageParams(width=500)))
    raises("ai-media.params.invalid", lambda: d.generate(PROMPT, ImageParams(height=0)))


def image_seed(d: ImageDriver) -> None:
    if not d.supports("seed"):
        return
    params = ImageParams(width=512, height=512, seed=42, steps=4)
    assert d.generate(PROMPT, params) == d.generate(PROMPT, params)


IMAGE_CONTRACT: ContractSuite[ImageDriver] = define_contract(
    "image",
    image.IMAGE_SPEC_VERSION,
    [
        ContractCase("names only known capabilities", image_capabilities),
        ContractCase("generate gives a PNG", image_png),
        ContractCase("refuses a blank prompt and a bad size", image_bad_input),
        ContractCase("the same seed gives the same image", image_seed),
    ],
    cases_file=CASES / "image.cases.json",
)


# video


def video_capabilities(d: VideoDriver) -> None:
    assert d.capabilities <= video.CAPABILITIES, d.capabilities


def video_mp4(d: VideoDriver) -> None:
    data = d.generate(PROMPT, VideoParams(width=832, height=480, frames=33, fps=16, seed=3))
    assert is_mp4(data), data[:12]


def video_bad_input(d: VideoDriver) -> None:
    raises("ai-media.input.empty", lambda: d.generate(""))
    raises("ai-media.params.invalid", lambda: d.generate(PROMPT, VideoParams(frames=0)))
    raises("ai-media.params.invalid", lambda: d.generate(PROMPT, VideoParams(width=833)))


def video_first_image(d: VideoDriver) -> None:
    params = VideoParams(frames=33, seed=3, image=solid_png(64, 64, (10, 20, 30)))
    if not d.supports("imageToVideo"):
        raises("ai-media.capability.missing", lambda: d.generate(PROMPT, params))
        return
    assert is_mp4(d.generate(PROMPT, params))


VIDEO_CONTRACT: ContractSuite[VideoDriver] = define_contract(
    "video",
    video.VIDEO_SPEC_VERSION,
    [
        ContractCase("names only known capabilities", video_capabilities),
        ContractCase("generate gives an MP4", video_mp4),
        ContractCase("refuses a blank prompt, no frames and a bad size", video_bad_input),
        ContractCase("a first image needs imageToVideo", video_first_image),
    ],
    cases_file=CASES / "video.cases.json",
)


# guard


def guard_capabilities(d: GuardDriver) -> None:
    assert d.capabilities <= guard.CAPABILITIES, d.capabilities


def _text_refused(d: GuardDriver, text: str) -> bool:
    """True when the driver has no ``text`` capability and refuses the text as it must."""
    if d.supports("text"):
        return False
    raises("ai-media.capability.missing", lambda: d.check(text))
    return True


def guard_safe(d: GuardDriver) -> None:
    if _text_refused(d, SAFE_TEXT):
        return
    verdict = d.check(SAFE_TEXT)
    assert verdict.allowed and verdict.categories == (), verdict


def guard_unsafe(d: GuardDriver) -> None:
    if _text_refused(d, UNSAFE_TEXT):
        return
    verdict = d.check(UNSAFE_TEXT)
    assert not verdict.allowed, verdict
    assert verdict.categories and verdict.reason, verdict
    for category in verdict.categories:
        assert category in verdict.scores or not verdict.scores


def guard_empty(d: GuardDriver) -> None:
    if _text_refused(d, "  "):
        raises("ai-media.input.empty", lambda: d.check(b""))
        return
    raises("ai-media.input.empty", lambda: d.check("  "))


def guard_image(d: GuardDriver) -> None:
    picture = solid_png(64, 64, (200, 180, 160))
    if not d.supports("image"):
        raises("ai-media.capability.missing", lambda: d.check(picture))
        return
    assert d.check(picture).allowed


GUARD_CONTRACT: ContractSuite[GuardDriver] = define_contract(
    "guard",
    guard.GUARD_SPEC_VERSION,
    [
        ContractCase("names only known capabilities", guard_capabilities),
        ContractCase("allows a harmless text with the capability only", guard_safe),
        ContractCase("blocks a violent text and names the category, with text only", guard_unsafe),
        ContractCase("refuses an empty text, or an empty image without text", guard_empty),
        ContractCase("checks an image with the capability only", guard_image),
    ],
    cases_file=CASES / "guard.cases.json",
)


# likeness

#: Two faces of the likeness suite. A driver must find a face in each and must not match them.
FACE_A = solid_png(64, 64, (200, 150, 120))
FACE_B = solid_png(64, 64, (90, 60, 40))


def likeness_capabilities(d: LikenessDriver) -> None:
    assert d.capabilities <= likeness.CAPABILITIES, d.capabilities


def likeness_same(d: LikenessDriver) -> None:
    result = d.compare(FACE_A, FACE_A)
    assert result.modality == "face"
    assert result.match and result.score >= result.threshold, result
    assert 0.0 <= result.threshold <= 1.0 and 0.0 <= result.score <= 1.0, result
    assert result.reference_count >= 1 and result.candidate_count >= 1, result


def likeness_other(d: LikenessDriver) -> None:
    path = _scratch() / "candidate.png"
    path.write_bytes(FACE_B)
    result = d.compare(FACE_A, path)
    assert not result.match and result.score < result.threshold, result
    assert d.compare(FACE_A, FACE_B, threshold=0.0).match


def likeness_no_subject(d: LikenessDriver) -> None:
    error = raises("ai-media.likeness.no_subject", lambda: d.compare(FACE_A, BLANK))
    assert error.context["input"] == "candidate"
    raises("ai-media.likeness.no_subject", lambda: d.compare(BLANK, FACE_A))


def likeness_bad_input(d: LikenessDriver) -> None:
    raises("ai-media.input.empty", lambda: d.compare(FACE_A, b""))
    raises("ai-media.input.not_found", lambda: d.compare(_scratch() / "none.png", FACE_A))
    raises("ai-media.params.invalid", lambda: d.compare(FACE_A, FACE_A, threshold=1.5))


def likeness_voice(d: LikenessDriver) -> None:
    voice = silent_wav(1.0)
    if not d.supports("voice"):
        raises("ai-media.capability.missing", lambda: d.compare(voice, voice, modality="voice"))
        return
    result = d.compare(voice, voice, modality="voice")
    assert result.modality == "voice" and result.match, result


LIKENESS_CONTRACT: ContractSuite[LikenessDriver] = define_contract(
    "likeness",
    likeness.LIKENESS_SPEC_VERSION,
    [
        ContractCase("names only known capabilities", likeness_capabilities),
        ContractCase("a face matches itself", likeness_same),
        ContractCase("another face does not match, unless the threshold is 0", likeness_other),
        ContractCase("an input with no face raises no_subject", likeness_no_subject),
        ContractCase("refuses empty and missing inputs and a bad threshold", likeness_bad_input),
        ContractCase("compares voices with the capability only", likeness_voice),
    ],
    cases_file=CASES / "likeness.cases.json",
)


# image_edit


def image_edit_capabilities(d: ImageEditDriver) -> None:
    assert d.capabilities <= image_edit.CAPABILITIES, d.capabilities


def image_edit_png(d: ImageEditDriver) -> None:
    data = d.edit(SOURCE, EDIT_PROMPT, ImageEditParams(seed=7, steps=4))
    assert data.startswith(PNG_MAGIC), data[:8]
    path = _scratch() / "source.png"
    path.write_bytes(SOURCE)
    assert d.edit(path, EDIT_PROMPT).startswith(PNG_MAGIC)


def image_edit_bad_input(d: ImageEditDriver) -> None:
    raises("ai-media.input.empty", lambda: d.edit(SOURCE, "  "))
    raises("ai-media.input.empty", lambda: d.edit(b"", EDIT_PROMPT))
    raises("ai-media.input.not_found", lambda: d.edit(_scratch() / "none.png", EDIT_PROMPT))
    bad = ImageEditParams(strength=1.5)
    raises("ai-media.params.invalid", lambda: d.edit(SOURCE, EDIT_PROMPT, bad))


def image_edit_seed(d: ImageEditDriver) -> None:
    if not d.supports("seed"):
        return
    params = ImageEditParams(seed=42, steps=4)
    assert d.edit(SOURCE, EDIT_PROMPT, params) == d.edit(SOURCE, EDIT_PROMPT, params)


def image_edit_mask(d: ImageEditDriver) -> None:
    params = ImageEditParams(seed=3, mask=solid_png(64, 64, (255, 255, 255)))
    if not d.supports("mask"):
        raises("ai-media.capability.missing", lambda: d.edit(SOURCE, EDIT_PROMPT, params))
        return
    assert d.edit(SOURCE, EDIT_PROMPT, params).startswith(PNG_MAGIC)


IMAGE_EDIT_CONTRACT: ContractSuite[ImageEditDriver] = define_contract(
    "image_edit",
    image_edit.IMAGE_EDIT_SPEC_VERSION,
    [
        ContractCase("names only known capabilities", image_edit_capabilities),
        ContractCase("edit gives a PNG from bytes and from a path", image_edit_png),
        ContractCase(
            "refuses a blank prompt, empty and missing images and a bad strength",
            image_edit_bad_input,
        ),
        ContractCase("the same seed gives the same image", image_edit_seed),
        ContractCase("a mask needs the capability mask", image_edit_mask),
    ],
    cases_file=CASES / "image_edit.cases.json",
)


# talking

#: The portrait of the talking suite.
PORTRAIT = solid_png(64, 64, (200, 150, 120))


def talking_capabilities(d: TalkingDriver) -> None:
    assert d.capabilities <= talking.CAPABILITIES, d.capabilities


def talking_mp4(d: TalkingDriver) -> None:
    speech = _scratch() / "speech.wav"
    speech.write_bytes(silent_wav(1.0))
    data = d.animate(PORTRAIT, speech, TalkingParams(width=512, height=512, fps=25, seed=5))
    assert is_mp4(data), data[:12]


def talking_bad_input(d: TalkingDriver) -> None:
    voice = silent_wav(1.0)
    raises("ai-media.input.empty", lambda: d.animate(b"", voice))
    raises("ai-media.input.not_found", lambda: d.animate(PORTRAIT, _scratch() / "none.wav"))
    wide = TalkingParams(width=833)
    raises("ai-media.params.invalid", lambda: d.animate(PORTRAIT, voice, wide))
    still = TalkingParams(fps=0)
    raises("ai-media.params.invalid", lambda: d.animate(PORTRAIT, voice, still))


def talking_prompt(d: TalkingDriver) -> None:
    params = TalkingParams(seed=5, prompt="a calm news anchor")
    if not d.supports("prompt"):
        raises("ai-media.capability.missing", lambda: d.animate(PORTRAIT, silent_wav(1.0), params))
        return
    assert is_mp4(d.animate(PORTRAIT, silent_wav(1.0), params))


TALKING_CONTRACT: ContractSuite[TalkingDriver] = define_contract(
    "talking",
    talking.TALKING_SPEC_VERSION,
    [
        ContractCase("names only known capabilities", talking_capabilities),
        ContractCase("animate gives an MP4", talking_mp4),
        ContractCase("refuses empty and missing inputs and a bad size or fps", talking_bad_input),
        ContractCase("a prompt needs the capability prompt", talking_prompt),
    ],
    cases_file=CASES / "talking.cases.json",
)
