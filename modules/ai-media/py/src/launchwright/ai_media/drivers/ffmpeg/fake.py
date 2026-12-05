"""The ``fake`` ffmpeg driver: no child process. Outputs are small JSON files that name the run."""

from __future__ import annotations

import json
from collections.abc import Mapping, Sequence
from dataclasses import replace
from pathlib import Path
from typing import Any

from launchwright.ai_media.services.errors import input_not_found
from launchwright.kernel import BaseDriver, LaunchwrightError

from .contract import (
    FFMPEG_SPEC_VERSION,
    PRESETS,
    MediaInfo,
    Preset,
    Progress,
    ProgressCallback,
    StreamInfo,
    Track,
    check_range,
    check_tracks,
    resolve_preset,
)

#: The media that ``probe`` gives for a file that ``media`` does not name.
DEFAULT_MEDIA = MediaInfo(
    path="",
    format="mov,mp4,m4a,3gp,3g2,mj2",
    duration=10.0,
    size=2_500_000,
    bit_rate=2_000_000,
    streams=(
        StreamInfo(0, "video", "h264", 10.0, 1_870_000, 1280, 720, 30.0, 300),
        StreamInfo(1, "audio", "aac", 10.0, 128_000, sample_rate=48000, channels=2),
    ),
)

#: The number of progress readings before the last one.
STEPS = 4


class FakeFfmpegDriver(BaseDriver):
    """Records each run in ``runs``. ``media`` maps a path to what ``probe`` gives for it.

    A run fails with ``ai-media.ffmpeg.failed`` when an input path contains a ``fail_on`` text.
    """

    def __init__(self, cfg: Mapping[str, Any] | None = None) -> None:
        super().__init__("fake", FFMPEG_SPEC_VERSION, ["copyCut"])
        self.presets: dict[str, Preset] = dict(PRESETS)
        self.media: dict[str, MediaInfo] = {}
        self.runs: list[dict[str, Any]] = []
        self.fail_on: tuple[str, ...] = tuple((cfg or {}).get("failOn", ("broken",)))

    def probe(self, path: str | Path) -> MediaInfo:
        source = self._input(path)
        return replace(self.media.get(str(source), DEFAULT_MEDIA), path=str(source))

    def encode(
        self,
        src: str | Path,
        dst: str | Path,
        preset: str | Preset,
        *,
        on_progress: ProgressCallback | None = None,
    ) -> None:
        chosen = resolve_preset(self.presets, preset)
        info = self.probe(src)
        run = {"op": "encode", "inputs": [str(src)], "preset": chosen.name}
        self._finish(run, Path(dst), replace(info, path=str(dst)), on_progress)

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
        info = self.probe(src)
        run = {"op": "cut", "inputs": [str(src)], "start": start, "end": end, "copy": copy}
        out = replace(info, path=str(dst), duration=max(0.0, min(end, info.duration) - start))
        self._finish(run, Path(dst), out, on_progress)

    def mix(
        self,
        tracks: Sequence[Track],
        dst: str | Path,
        *,
        on_progress: ProgressCallback | None = None,
    ) -> None:
        check_tracks(tracks)
        total = max(self.probe(t.path).duration + t.delay for t in tracks)
        run = {
            "op": "mix",
            "inputs": [str(t.path) for t in tracks],
            "volumes": [t.volume for t in tracks],
            "delays": [t.delay for t in tracks],
        }
        audio = StreamInfo(0, "audio", "aac", total, 128_000, sample_rate=48000, channels=2)
        out = MediaInfo(str(dst), "mov,mp4,m4a,3gp,3g2,mj2", total, streams=(audio,))
        self._finish(run, Path(dst), out, on_progress)

    def _input(self, path: str | Path) -> Path:
        source = Path(path)
        if not source.is_file():
            raise input_not_found(source)
        if any(text in str(source) for text in self.fail_on):
            raise LaunchwrightError(
                "ai-media.ffmpeg.failed",
                f"fake ffmpeg failed on '{source}': Invalid data found when processing input",
                context={"tool": "fake", "path": str(source), "exit_code": 1},
            )
        return source

    def _finish(
        self,
        run: dict[str, Any],
        dst: Path,
        out: MediaInfo,
        on_progress: ProgressCallback | None,
    ) -> None:
        for step in range(STEPS):
            if on_progress is not None:
                on_progress(Progress(time=out.duration * step / STEPS, total=out.duration))
        dst.parent.mkdir(parents=True, exist_ok=True)
        dst.write_text(json.dumps(run))
        self.media[str(dst)] = out
        self.runs.append(run)
        if on_progress is not None:
            on_progress(Progress(time=out.duration, total=out.duration, done=True))
