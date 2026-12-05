"""A parser for the ``-progress pipe:1`` stream of ffmpeg.

ffmpeg writes blocks of ``key=value`` lines. Each block ends with ``progress=continue`` or, for
the last block, ``progress=end``. ``out_time_us`` and ``out_time_ms`` both hold microseconds
(the name of ``out_time_ms`` is wrong in ffmpeg). The first block often holds ``N/A``. Some
builds print a negative number where others print ``N/A``. Both mean "no reading".
"""

from __future__ import annotations

from launchwright.ai_media.drivers.ffmpeg.contract import Progress


def _int(value: str | None) -> int | None:
    if value is None:
        return None
    try:
        return int(value.strip())
    except ValueError:
        return None


def _clock(value: str | None) -> float | None:
    """Seconds of ``HH:MM:SS.ffffff``, or None."""
    if value is None or value.count(":") != 2:
        return None
    hours, minutes, seconds = value.strip().split(":")
    try:
        total = int(hours) * 3600 + int(minutes) * 60 + float(seconds)
    except ValueError:
        return None
    return total if total >= 0 else None


def _speed(value: str | None) -> float | None:
    if value is None or not value.strip().endswith("x"):
        return None
    try:
        return float(value.strip()[:-1])
    except ValueError:
        return None


class ProgressParser:
    """Feed it lines. ``feed`` gives a ``Progress`` at the end of each block, else None.

    The time never goes back: a block without a reading repeats the last time.
    """

    def __init__(self, total: float | None) -> None:
        self.total = total
        self.time = 0.0
        self.ended = False
        self._block: dict[str, str] = {}

    def feed(self, line: str) -> Progress | None:
        key, sep, value = line.strip().partition("=")
        if not sep:
            return None
        self._block[key] = value
        if key != "progress":
            return None
        block, self._block = self._block, {}
        micros = _int(block.get("out_time_us"))
        if micros is None or micros < 0:
            micros = _int(block.get("out_time_ms"))
        if micros is not None and micros >= 0:
            seconds: float | None = micros / 1_000_000
        else:
            seconds = _clock(block.get("out_time"))
        if seconds is not None:
            self.time = max(self.time, seconds)
        self.ended = value.strip() == "end"
        frame = _int(block.get("frame"))
        return Progress(
            time=self.time,
            total=self.total,
            frame=frame if frame is not None and frame >= 0 else None,
            speed=_speed(block.get("speed")),
            done=self.ended,
        )
