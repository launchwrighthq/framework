"""The ``ffmpeg`` driver kind: probe, encode, cut and mix media files, with progress."""

from __future__ import annotations

from collections.abc import Callable, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Literal, Protocol, runtime_checkable

from launchwright.kernel import Driver, LaunchwrightError

FFMPEG_SPEC_VERSION = "1"

#: ``copyCut``: ``cut(copy=True)`` cuts without a new encode.
CAPABILITIES = frozenset({"copyCut"})

StreamKind = Literal["video", "audio", "subtitle", "data"]


@dataclass(frozen=True)
class StreamInfo:
    """One stream of a media file."""

    index: int
    kind: StreamKind
    codec: str
    duration: float | None = None
    bit_rate: int | None = None
    width: int | None = None
    height: int | None = None
    fps: float | None = None
    frames: int | None = None
    sample_rate: int | None = None
    channels: int | None = None
    language: str | None = None


@dataclass(frozen=True)
class MediaInfo:
    """What ffprobe knows about a media file. ``duration`` is in seconds."""

    path: str
    format: str
    duration: float
    size: int | None = None
    bit_rate: int | None = None
    streams: tuple[StreamInfo, ...] = ()

    @property
    def video(self) -> StreamInfo | None:
        """The first video stream, or None."""
        return next((s for s in self.streams if s.kind == "video"), None)

    @property
    def audio(self) -> StreamInfo | None:
        """The first audio stream, or None."""
        return next((s for s in self.streams if s.kind == "audio"), None)


@dataclass(frozen=True)
class Preset:
    """The codecs and quality of an encode. ``video_codec=None`` drops the video stream."""

    name: str
    video_codec: str | None = "libx264"
    crf: int | None = 23
    speed: str | None = "medium"
    pix_fmt: str | None = "yuv420p"
    audio_codec: str | None = "aac"
    audio_bitrate: str | None = "128k"
    max_height: int | None = None
    extra: tuple[str, ...] = ()


#: The presets that every driver knows. A driver config can add more under ``presets``.
PRESETS: dict[str, Preset] = {
    "h264": Preset("h264", extra=("-movflags", "+faststart")),
    "h264-720p": Preset("h264-720p", max_height=720, extra=("-movflags", "+faststart")),
    "h265": Preset("h265", video_codec="libx265", crf=18, extra=("-tag:v", "hvc1")),
    "aac": Preset("aac", video_codec=None, crf=None, speed=None, pix_fmt=None),
    "mp3": Preset(
        "mp3",
        video_codec=None,
        crf=None,
        speed=None,
        pix_fmt=None,
        audio_codec="libmp3lame",
        audio_bitrate="192k",
    ),
    "wav16k": Preset(
        "wav16k",
        video_codec=None,
        crf=None,
        speed=None,
        pix_fmt=None,
        audio_codec="pcm_s16le",
        audio_bitrate=None,
        extra=("-ar", "16000", "-ac", "1"),
    ),
}


@dataclass(frozen=True)
class Track:
    """One input of ``mix``: the audio of a file, with a gain and a start delay in seconds."""

    path: str | Path
    volume: float = 1.0
    delay: float = 0.0


@dataclass(frozen=True)
class Progress:
    """How far a run is. ``time`` and ``total`` are seconds of output. ``done`` is the last one."""

    time: float
    total: float | None
    frame: int | None = None
    speed: float | None = None
    done: bool = False

    @property
    def ratio(self) -> float | None:
        """``time / total`` in 0..1, or None without a total."""
        if self.done:
            return 1.0
        if not self.total or self.total <= 0:
            return None
        return max(0.0, min(1.0, self.time / self.total))


ProgressCallback = Callable[[Progress], None]


@runtime_checkable
class FfmpegDriver(Driver, Protocol):
    """ffmpeg and ffprobe. An output file appears only when the run succeeds."""

    presets: dict[str, Preset]

    def probe(self, path: str | Path) -> MediaInfo:
        """Raise ``ai-media.input.not_found`` for a missing file."""
        ...

    def encode(
        self,
        src: str | Path,
        dst: str | Path,
        preset: str | Preset,
        *,
        on_progress: ProgressCallback | None = None,
    ) -> None:
        """Encode ``src`` into ``dst``. Raise ``ai-media.ffmpeg.preset`` for an unknown name."""
        ...

    def cut(
        self,
        src: str | Path,
        dst: str | Path,
        start: float,
        end: float,
        *,
        copy: bool = False,
        on_progress: ProgressCallback | None = None,
    ) -> None:
        """Keep ``start`` to ``end`` seconds. Raise ``ai-media.ffmpeg.range`` for a bad range."""
        ...

    def mix(
        self,
        tracks: Sequence[Track],
        dst: str | Path,
        *,
        on_progress: ProgressCallback | None = None,
    ) -> None:
        """Mix the audio of the tracks into one. Raise ``ai-media.ffmpeg.tracks`` for none."""
        ...


def resolve_preset(presets: dict[str, Preset], preset: str | Preset) -> Preset:
    """The preset of a name. Raise ``ai-media.ffmpeg.preset``."""
    if isinstance(preset, Preset):
        return preset
    found = presets.get(preset)
    if found is None:
        raise LaunchwrightError(
            "ai-media.ffmpeg.preset",
            f"No ffmpeg preset '{preset}'",
            context={"preset": preset, "known": sorted(presets)},
        )
    return found


def check_range(start: float, end: float) -> None:
    """Raise ``ai-media.ffmpeg.range`` unless ``0 <= start < end``."""
    if start < 0 or end <= start:
        raise LaunchwrightError(
            "ai-media.ffmpeg.range",
            f"A cut needs 0 <= start < end, got start {start} and end {end}",
            context={"start": start, "end": end},
        )


def check_tracks(tracks: Sequence[Track]) -> None:
    """Raise ``ai-media.ffmpeg.tracks`` for no tracks or a negative delay."""
    if not tracks:
        raise LaunchwrightError("ai-media.ffmpeg.tracks", "mix needs at least one track")
    for track in tracks:
        if track.delay < 0 or track.volume < 0:
            raise LaunchwrightError(
                "ai-media.ffmpeg.tracks",
                f"Track '{track.path}' has a negative delay or volume",
                context={"path": str(track.path)},
            )
