"""The ``ffmpeg`` driver: runs the ffmpeg and ffprobe binaries that the config names.

A run writes to ``<name>.part<suffix>`` and renames the file on success, so a failed or
stopped run never leaves a file that looks complete. Progress comes from ``-progress pipe:1``.
"""

from __future__ import annotations

import json
import shutil
import subprocess
import tempfile
import threading
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any

from launchwright.ai_media.services.config import DriverConfig
from launchwright.ai_media.services.errors import input_not_found
from launchwright.ai_media.services.progress import ProgressParser
from launchwright.kernel import BaseDriver, LaunchwrightError
from pydantic import Field, field_validator

from .contract import (
    FFMPEG_SPEC_VERSION,
    PRESETS,
    MediaInfo,
    Preset,
    Progress,
    ProgressCallback,
    StreamInfo,
    StreamKind,
    Track,
    check_range,
    check_tracks,
    resolve_preset,
)

#: The number of stderr characters that a failure keeps.
STDERR_TAIL = 2000


class PresetConfig(DriverConfig):
    """A preset in the driver config, for example ``presets.web = { crf = 20 }``."""

    video_codec: str | None = "libx264"
    crf: int | None = 23
    speed: str | None = "medium"
    pix_fmt: str | None = "yuv420p"
    audio_codec: str | None = "aac"
    audio_bitrate: str | None = "128k"
    max_height: int | None = Field(default=None, gt=0)
    extra: tuple[str, ...] = ()


class FfmpegConfig(DriverConfig):
    """Config of the ``ffmpeg`` driver. A binary is a path or a name on ``PATH``.

    ``probe_timeout`` and ``run_timeout`` are the seconds that one ffprobe call and one ffmpeg
    run may take. A run past its timeout is killed and raises ``ai-media.ffmpeg.timeout``.
    """

    binary: str = "ffmpeg"
    ffprobe: str = "ffprobe"
    threads: int | None = Field(default=None, gt=0)
    probe_timeout: float = Field(default=60.0, gt=0)
    run_timeout: float = Field(default=21_600.0, gt=0)
    presets: dict[str, PresetConfig] = Field(default_factory=dict)

    @field_validator("binary", "ffprobe")
    @classmethod
    def _found(cls, value: str) -> str:
        found = shutil.which(value)
        if found is None:
            raise ValueError(f"no executable '{value}'; install ffmpeg or set the full path")
        return found


def _number(raw: Any) -> float | None:
    if raw is None or raw == "N/A":
        return None
    try:
        return float(raw)
    except (TypeError, ValueError):
        return None


def _integer(raw: Any) -> int | None:
    value = _number(raw)
    return int(value) if value is not None else None


def _rate(raw: Any) -> float | None:
    """Frames per second of ``30000/1001``. A ``0/0`` rate is None."""
    if not isinstance(raw, str) or "/" not in raw:
        return _number(raw)
    num, den = raw.split("/", 1)
    top, bottom = _number(num), _number(den)
    if top is None or not bottom:
        return None
    return round(top / bottom, 3) or None


def parse_probe(path: str, payload: Mapping[str, Any]) -> MediaInfo:
    """The ``MediaInfo`` of ``ffprobe -print_format json -show_format -show_streams`` output."""
    fmt = payload.get("format") or {}
    streams: list[StreamInfo] = []
    for raw in payload.get("streams") or []:
        codec_type = raw.get("codec_type")
        kind: StreamKind = (
            codec_type if codec_type in ("video", "audio", "subtitle", "data") else "data"
        )
        tags = raw.get("tags") or {}
        streams.append(
            StreamInfo(
                index=int(raw.get("index", len(streams))),
                kind=kind,
                codec=str(raw.get("codec_name", "unknown")),
                duration=_number(raw.get("duration")),
                bit_rate=_integer(raw.get("bit_rate")),
                width=_integer(raw.get("width")),
                height=_integer(raw.get("height")),
                fps=(_rate(raw.get("avg_frame_rate")) or _rate(raw.get("r_frame_rate")))
                if kind == "video"
                else None,
                frames=_integer(raw.get("nb_frames")),
                sample_rate=_integer(raw.get("sample_rate")),
                channels=_integer(raw.get("channels")),
                language=tags.get("language"),
            )
        )
    duration = _number(fmt.get("duration"))
    if duration is None:
        duration = max((s.duration or 0.0 for s in streams), default=0.0)
    return MediaInfo(
        path=path,
        format=str(fmt.get("format_name", "unknown")),
        duration=duration,
        size=_integer(fmt.get("size")),
        bit_rate=_integer(fmt.get("bit_rate")),
        streams=tuple(streams),
    )


def preset_args(preset: Preset) -> list[str]:
    """The output options of a preset."""
    args: list[str] = []
    if preset.video_codec is None:
        args.append("-vn")
    else:
        args += ["-c:v", preset.video_codec]
        if preset.crf is not None:
            args += ["-crf", str(preset.crf)]
        if preset.speed is not None:
            args += ["-preset", preset.speed]
        if preset.pix_fmt is not None:
            args += ["-pix_fmt", preset.pix_fmt]
        if preset.max_height is not None:
            args += ["-vf", f"scale=-2:'min(ih,{preset.max_height})'"]
    if preset.audio_codec is None:
        args.append("-an")
    else:
        args += ["-c:a", preset.audio_codec]
        if preset.audio_bitrate is not None:
            args += ["-b:a", preset.audio_bitrate]
    return [*args, *preset.extra]


def cut_args(
    src: Path, start: float, end: float, *, copy: bool, preset: Preset | None
) -> list[str]:
    """The arguments of a cut. ``-ss`` before ``-i`` seeks fast; a new encode stays exact."""
    args = ["-ss", f"{start:.3f}", "-i", str(src), "-t", f"{end - start:.3f}"]
    if copy:
        return [*args, "-c", "copy", "-avoid_negative_ts", "make_zero"]
    return [*args, *(preset_args(preset) if preset is not None else [])]


def mix_args(tracks: Sequence[Track]) -> list[str]:
    """The arguments of a mix: one ``adelay`` and ``volume`` per track, then ``amix``."""
    inputs: list[str] = []
    chains: list[str] = []
    for i, track in enumerate(tracks):
        inputs += ["-i", str(track.path)]
        delay = round(track.delay * 1000)
        chains.append(f"[{i}:a]adelay={delay}:all=1,volume={track.volume:g}[a{i}]")
    labels = "".join(f"[a{i}]" for i in range(len(tracks)))
    chains.append(f"{labels}amix=inputs={len(tracks)}:duration=longest:normalize=0[mix]")
    return [*inputs, "-filter_complex", ";".join(chains), "-map", "[mix]"]


class FfmpegCliDriver(BaseDriver):
    """Runs ffmpeg and ffprobe as child processes."""

    def __init__(self, cfg: Mapping[str, Any] | None = None) -> None:
        super().__init__("ffmpeg", FFMPEG_SPEC_VERSION, ["copyCut"])
        config = FfmpegConfig.model_validate(dict(cfg or {}))
        self.binary = config.binary
        self.ffprobe = config.ffprobe
        self.threads = config.threads
        self.probe_timeout = config.probe_timeout
        self.run_timeout = config.run_timeout
        self.presets: dict[str, Preset] = dict(PRESETS)
        for name, preset in config.presets.items():
            self.presets[name] = Preset(name, **preset.model_dump())

    def probe(self, path: str | Path) -> MediaInfo:
        source = Path(path)
        if not source.is_file():
            raise input_not_found(source)
        cmd = [
            self.ffprobe,
            "-v",
            "error",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
            str(source),
        ]
        try:
            result = subprocess.run(
                cmd, capture_output=True, text=True, check=False, timeout=self.probe_timeout
            )
        except OSError as e:
            raise _tool_error(self.ffprobe, e) from e
        except subprocess.TimeoutExpired as e:
            raise _timed_out("ffprobe", source, self.probe_timeout) from e
        if result.returncode != 0:
            raise _failed("ffprobe", source, result.returncode, result.stderr)
        try:
            payload = json.loads(result.stdout)
        except json.JSONDecodeError as e:
            raise LaunchwrightError(
                "ai-media.ffmpeg.failed",
                f"ffprobe gave output that is not JSON for '{source}'",
                context={"path": str(source)},
            ) from e
        return parse_probe(str(source), payload)

    def encode(
        self,
        src: str | Path,
        dst: str | Path,
        preset: str | Preset,
        *,
        on_progress: ProgressCallback | None = None,
    ) -> None:
        chosen = resolve_preset(self.presets, preset)
        total = self.probe(src).duration if on_progress is not None else None
        self._run(["-i", str(src), *preset_args(chosen)], Path(dst), total, on_progress)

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
        check_range(start, end)
        source = Path(src)
        if not source.is_file():
            raise input_not_found(source)
        args = cut_args(source, start, end, copy=copy, preset=None)
        self._run(args, Path(dst), end - start, on_progress)

    def mix(
        self,
        tracks: Sequence[Track],
        dst: str | Path,
        *,
        on_progress: ProgressCallback | None = None,
    ) -> None:
        check_tracks(tracks)
        total = max(self.probe(t.path).duration + t.delay for t in tracks)
        self._run(mix_args(tracks), Path(dst), total, on_progress)

    def _run(
        self, args: list[str], dst: Path, total: float | None, on_progress: ProgressCallback | None
    ) -> None:
        dst.parent.mkdir(parents=True, exist_ok=True)
        part = dst.with_name(f"{dst.stem}.part{dst.suffix}")
        threads = ["-threads", str(self.threads)] if self.threads else []
        cmd = [
            self.binary,
            "-hide_banner",
            "-nostdin",
            "-y",
            "-v",
            "error",
            "-nostats",
            "-progress",
            "pipe:1",
            *args,
            *threads,
            str(part),
        ]
        parser = ProgressParser(total)
        with tempfile.TemporaryFile() as err:
            try:
                proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=err, text=True)
            except OSError as e:
                raise _tool_error(self.binary, e) from e
            # A timer, not a deadline check: a stuck ffmpeg blocks the read of its progress.
            expired = threading.Event()

            def expire() -> None:
                expired.set()
                proc.kill()

            watchdog = threading.Timer(self.run_timeout, expire)
            watchdog.daemon = True
            watchdog.start()
            try:
                if proc.stdout is not None:
                    for line in proc.stdout:
                        reading = parser.feed(line)
                        if reading is not None and on_progress is not None:
                            on_progress(reading)
                code = proc.wait()
            except BaseException:
                proc.kill()
                proc.wait()
                part.unlink(missing_ok=True)
                raise
            finally:
                watchdog.cancel()
                if proc.stdout is not None:
                    proc.stdout.close()
            err.seek(0)
            stderr = err.read().decode("utf-8", errors="replace")
        if expired.is_set():
            part.unlink(missing_ok=True)
            raise _timed_out("ffmpeg", dst, self.run_timeout)
        if code != 0 or not part.is_file():
            part.unlink(missing_ok=True)
            raise _failed("ffmpeg", dst, code, stderr or "no output file")
        part.replace(dst)
        if on_progress is not None and not parser.ended:
            on_progress(Progress(time=total or parser.time, total=total, done=True))


def _tool_error(binary: str, cause: OSError) -> LaunchwrightError:
    return LaunchwrightError(
        "ai-media.ffmpeg.tool_missing",
        f"Cannot start '{binary}': {cause.strerror or type(cause).__name__}",
        context={"binary": binary},
    )


def _timed_out(tool: str, path: Path, seconds: float) -> LaunchwrightError:
    return LaunchwrightError(
        "ai-media.ffmpeg.timeout",
        f"{tool} ran past {seconds:g} s on '{path}' and was stopped",
        context={"tool": tool, "path": str(path), "timeout": seconds},
    )


def _failed(tool: str, path: Path, code: int, stderr: str) -> LaunchwrightError:
    tail = stderr.strip()[-STDERR_TAIL:]
    return LaunchwrightError(
        "ai-media.ffmpeg.failed",
        f"{tool} failed on '{path}' with exit code {code}: {tail}",
        context={"tool": tool, "path": str(path), "exit_code": code, "stderr": tail},
    )
