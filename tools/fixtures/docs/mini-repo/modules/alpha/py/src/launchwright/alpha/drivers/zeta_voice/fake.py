"""A voice that speaks nothing. Tests use it."""

from launchwright.kernel import BaseDriver


class FakeVoiceDriver(BaseDriver):
    """Records each call in ``calls``."""

    def __init__(self) -> None:
        super().__init__("fake", "1", ["clone"])
