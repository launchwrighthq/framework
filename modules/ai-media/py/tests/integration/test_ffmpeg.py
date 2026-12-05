import json
from pathlib import Path

import pytest
from launchwright.ai_media import FakeFfmpegDriver, FfmpegCliDriver, Progress, ProgressParser, Track
from launchwright.ai_media.drivers.ffmpeg.ffmpeg import mix_args, parse_probe
from launchwright.ai_media.testing import FFMPEG_CONTRACT, raises
from launchwright.kernel import LaunchwrightError
from launchwright.kernel.testing import contract_tests

FIXTURES = Path(__file__).resolve().parents[3] / "fixtures"
# Stub ffmpeg and ffprobe scripts; module.toml [testing] binaries lists both names.
BIN = Path(__file__).resolve().parents[1] / "support" / "bin"


def make_stub() -> FfmpegCliDriver:
    return FfmpegCliDriver({"binary": str(BIN / "ffmpeg"), "ffprobe": str(BIN / "ffprobe")})


test_fake = contract_tests(FFMPEG_CONTRACT, FakeFfmpegDriver)
test_ffmpeg_stub = contract_tests(FFMPEG_CONTRACT, make_stub)


def src(tmp_path: Path, name: str = "clip.mp4") -> Path:
    path = tmp_path / name
    path.write_bytes(b"LW-MEDIA")
    return path


def argv(path: Path) -> list[str]:
    args: list[str] = json.loads(path.read_text())["argv"]
    return args


def test_parse_probe_reads_the_ffprobe_json() -> None:
    info = parse_probe("clip.mp4", json.loads((FIXTURES / "ffprobe.json").read_text()))
    assert (info.format, info.duration, info.size, info.bit_rate) == (
        "mov,mp4,m4a,3gp,3g2,mj2",
        12.5125,
        7746871,
        4953073,
    )
    video, audio = info.video, info.audio
    assert video is not None
    assert audio is not None
    assert (video.codec, video.width, video.height, video.fps, video.frames) == (
        "h264",
        1920,
        1080,
        29.97,
        375,
    )
    assert (audio.codec, audio.sample_rate, audio.channels, audio.fps, audio.language) == (
        "aac",
        48000,
        2,
        None,
        "eng",
    )


def test_parse_probe_takes_the_longest_stream_without_a_format_duration() -> None:
    info = parse_probe(
        "a.wav",
        {
            "format": {"format_name": "wav", "duration": "N/A"},
            "streams": [{"index": 0, "codec_type": "audio", "duration": "3.5"}],
        },
    )
    assert info.duration == 3.5
    assert info.video is None
    assert info.streams[0].codec == "unknown"


def test_progress_parser_reads_blocks_and_skips_readings_without_a_value() -> None:
    parser = ProgressParser(total=10.0)
    readings: list[Progress] = []
    lines = [
        "frame=0",
        "out_time_us=N/A",
        "out_time_ms=N/A",
        "speed=N/A",
        "progress=continue",
        "frame=120",
        "out_time_us=4000000",
        "speed=7.98x",
        "progress=continue",
        "out_time_us=-9223372036854775807",
        "out_time=00:00:02.500000",
        "progress=continue",
        "frame=300",
        "out_time_ms=10000000",
        "progress=end",
        "not a key value line",
    ]
    for line in lines:
        reading = parser.feed(line)
        if reading is not None:
            readings.append(reading)
    assert [r.time for r in readings] == [0.0, 4.0, 4.0, 10.0]
    assert [r.ratio for r in readings] == [0.0, 0.4, 0.4, 1.0]
    assert readings[1].speed == 7.98
    assert readings[1].frame == 120
    assert readings[0].speed is None
    assert [r.done for r in readings] == [False, False, False, True]


def test_progress_without_a_total_has_no_ratio() -> None:
    assert Progress(time=3.0, total=None).ratio is None
    assert Progress(time=3.0, total=None, done=True).ratio == 1.0


def test_encode_runs_ffmpeg_with_the_preset_and_writes_through_a_part_file(
    tmp_path: Path,
) -> None:
    driver = make_stub()
    dst = tmp_path / "out" / "web.mp4"
    readings: list[Progress] = []
    driver.encode(src(tmp_path), dst, "h264-720p", on_progress=readings.append)
    args = argv(dst)
    assert args[:8] == [
        "-hide_banner",
        "-nostdin",
        "-y",
        "-v",
        "error",
        "-nostats",
        "-progress",
        "pipe:1",
    ]
    assert args[-1] == str(tmp_path / "out" / "web.part.mp4")
    joined = " ".join(args)
    assert "-c:v libx264 -crf 23 -preset medium -pix_fmt yuv420p" in joined
    assert "-vf scale=-2:'min(ih,720)'" in joined
    assert "-c:a aac -b:a 128k -movflags +faststart" in joined
    assert [round(r.ratio or 0, 2) for r in readings] == [0.0, 0.33, 0.67, 1.0]
    assert readings[-1].done
    assert readings[-1].total == 12.5125


def test_audio_presets_drop_the_video(tmp_path: Path) -> None:
    driver = make_stub()
    driver.encode(src(tmp_path), tmp_path / "speech.wav", "wav16k")
    joined = " ".join(argv(tmp_path / "speech.wav"))
    assert "-vn -c:a pcm_s16le -ar 16000 -ac 1" in joined


def test_config_adds_presets_and_threads(tmp_path: Path) -> None:
    driver = FfmpegCliDriver(
        {
            "binary": str(BIN / "ffmpeg"),
            "ffprobe": str(BIN / "ffprobe"),
            "threads": 4,
            "presets": {"web": {"crf": 20, "speed": "slow", "audioBitrate": "96k"}},
        }
    )
    driver.encode(src(tmp_path), tmp_path / "w.mp4", "web")
    joined = " ".join(argv(tmp_path / "w.mp4"))
    assert "-crf 20 -preset slow" in joined
    assert "-b:a 96k" in joined
    assert "-threads 4" in joined


def test_cut_seeks_before_the_input_and_copies_on_request(tmp_path: Path) -> None:
    driver = make_stub()
    source = src(tmp_path)
    driver.cut(source, tmp_path / "copy.mp4", 1.5, 4.0, copy=True)
    assert argv(tmp_path / "copy.mp4")[8:16] == [
        "-ss",
        "1.500",
        "-i",
        str(source),
        "-t",
        "2.500",
        "-c",
        "copy",
    ]
    readings: list[Progress] = []
    driver.cut(source, tmp_path / "exact.mp4", 1.5, 4.0, on_progress=readings.append)
    assert "-c" not in argv(tmp_path / "exact.mp4")
    assert readings[-1].total == 2.5


def test_mix_builds_one_filter_graph() -> None:
    args = mix_args([Track("voice.wav"), Track("music.mp3", volume=0.25, delay=1.2)])
    assert args == [
        "-i",
        "voice.wav",
        "-i",
        "music.mp3",
        "-filter_complex",
        "[0:a]adelay=0:all=1,volume=1[a0];[1:a]adelay=1200:all=1,volume=0.25[a1];"
        "[a0][a1]amix=inputs=2:duration=longest:normalize=0[mix]",
        "-map",
        "[mix]",
    ]


def test_mix_total_is_the_longest_track_with_its_delay(tmp_path: Path) -> None:
    readings: list[Progress] = []
    tracks = [Track(src(tmp_path, "a.wav")), Track(src(tmp_path, "b.wav"), delay=2.0)]
    make_stub().mix(tracks, tmp_path / "mix.m4a", on_progress=readings.append)
    assert readings[-1].total == 14.5125


def test_a_late_failure_removes_the_part_file_and_keeps_stderr(tmp_path: Path) -> None:
    dst = tmp_path / "fail-late.mp4"
    error = raises("ai-media.ffmpeg.failed", lambda: make_stub().encode(src(tmp_path), dst, "h264"))
    assert error.context["exit_code"] == 228
    assert "No space left on device" in error.context["stderr"]
    assert sorted(p.name for p in tmp_path.iterdir()) == ["clip.mp4"]


def test_an_error_in_the_callback_stops_the_run_and_removes_the_part_file(
    tmp_path: Path,
) -> None:
    def stop(reading: Progress) -> None:
        if reading.time > 0:
            raise KeyboardInterrupt

    with pytest.raises(KeyboardInterrupt):
        make_stub().encode(src(tmp_path), tmp_path / "out.mp4", "h264", on_progress=stop)
    assert sorted(p.name for p in tmp_path.iterdir()) == ["clip.mp4"]


def test_ffprobe_failure_names_the_tool_and_the_file(tmp_path: Path) -> None:
    error = raises("ai-media.ffmpeg.failed", lambda: make_stub().probe(src(tmp_path, "broken.mov")))
    assert error.context["tool"] == "ffprobe"
    assert "Invalid data found" in str(error)


def test_a_binary_that_does_not_exist_fails_the_config() -> None:
    with pytest.raises(ValueError, match="no executable"):
        FfmpegCliDriver({"binary": "/nonexistent/ffmpeg", "ffprobe": str(BIN / "ffprobe")})


def test_fake_records_runs_and_probes_its_outputs(tmp_path: Path) -> None:
    fake = FakeFfmpegDriver()
    source = src(tmp_path)
    fake.cut(source, tmp_path / "c.mp4", 2.0, 5.0)
    assert fake.probe(tmp_path / "c.mp4").duration == 3.0
    assert fake.runs[-1] == {
        "op": "cut",
        "inputs": [str(source)],
        "start": 2.0,
        "end": 5.0,
        "copy": False,
    }
    with pytest.raises(LaunchwrightError):
        fake.encode(source, tmp_path / "x.mp4", "none")


def stuck(tmp_path: Path) -> FfmpegCliDriver:
    """A driver whose ffmpeg and ffprobe never end, with timeouts of 0.2 s."""
    folder = tmp_path / "stuck"
    folder.mkdir()
    for name in ("ffmpeg", "ffprobe"):
        (folder / name).write_text("#!/bin/sh\nwhile true; do :; done\n", encoding="utf-8")
        (folder / name).chmod(0o755)
    return FfmpegCliDriver(
        {
            "binary": str(folder / "ffmpeg"),
            "ffprobe": str(folder / "ffprobe"),
            "probeTimeout": 0.2,
            "runTimeout": 0.2,
        }
    )


def test_a_stuck_ffprobe_fails_at_its_timeout(tmp_path: Path) -> None:
    error = raises("ai-media.ffmpeg.timeout", lambda: stuck(tmp_path).probe(src(tmp_path)))
    assert error.context["tool"] == "ffprobe"


def test_a_stuck_ffmpeg_fails_at_its_timeout_and_leaves_no_file(tmp_path: Path) -> None:
    driver, source = stuck(tmp_path), src(tmp_path)
    error = raises(
        "ai-media.ffmpeg.timeout", lambda: driver.encode(source, tmp_path / "out.mp4", "h264")
    )
    assert error.context["tool"] == "ffmpeg"
    assert sorted(p.name for p in tmp_path.iterdir()) == ["clip.mp4", "stuck"]
