"""Submodule ``watchdog``: host self destroy and the control side reapers."""

from .services.watchdog import (
    BeatFile,
    BeatSource,
    HostWatchdog,
    Verdict,
    reap_silent,
    reap_slow,
    silent_for,
)

__all__ = [
    "BeatFile",
    "BeatSource",
    "HostWatchdog",
    "Verdict",
    "reap_silent",
    "reap_slow",
    "silent_for",
]
