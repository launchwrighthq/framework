"""The ``ZetaVoice`` driver kind. A voice driver speaks text."""

from typing import Protocol

from launchwright.kernel import Driver

ZETA_VOICE_SPEC_VERSION = "1"

#: ``clone``: ``clone_voice`` makes a new voice from audio samples.
#: ``stream``: the driver sends audio before the text ends.
CAPABILITIES = frozenset({"clone", "stream"})


class ZetaVoiceDriver(Driver, Protocol):
    """The voice interface."""
