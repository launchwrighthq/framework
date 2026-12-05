"""The JSON of a result (``dataclasses.asdict``) is the shape of the TS types in ``index.mts``.

``ts/tests/unit/wire.test.mts`` checks the same files against the TS types.
"""

import json
from dataclasses import asdict
from pathlib import Path
from typing import Any

from launchwright.ai_media import FakeGuardDriver, FakeLikenessDriver, FakeSttDriver
from launchwright.ai_media.drivers.ffmpeg.ffmpeg import parse_probe
from launchwright.ai_media.testing import FACE_A, FACE_B

FIXTURES = Path(__file__).resolve().parents[3] / "fixtures"


def wire(name: str) -> Any:
    return json.loads((FIXTURES / "wire" / f"{name}.json").read_text())


def plain(value: Any) -> Any:
    """The value after a JSON round trip: tuples become lists."""
    return json.loads(json.dumps(asdict(value)))


def test_transcript_json() -> None:
    result = FakeSttDriver().transcribe(b"RIFF", language="en", words=True)
    assert plain(result) == wire("transcript")


def test_media_info_json() -> None:
    info = parse_probe("clip.mp4", json.loads((FIXTURES / "ffprobe.json").read_text()))
    assert plain(info) == wire("media-info")


def test_verdict_json() -> None:
    assert plain(FakeGuardDriver().check("I will hurt you")) == wire("verdict")


def test_likeness_json() -> None:
    assert plain(FakeLikenessDriver().compare(FACE_A, FACE_B)) == wire("likeness")
