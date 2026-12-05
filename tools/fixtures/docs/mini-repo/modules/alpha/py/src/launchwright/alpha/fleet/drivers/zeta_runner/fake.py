"""A runner that starts no machine. Tests use it."""

from launchwright.kernel import BaseDriver


class FakeRunner(BaseDriver):
    """Keeps each job in ``jobs``."""

    def __init__(self) -> None:
        super().__init__("fake", "3", ["gpu"])
