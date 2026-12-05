"""An in-memory store for tests. It forgets everything at exit."""

from launchwright.kernel import BaseDriver


class FakeStoreDriver(BaseDriver):
    """Keeps each value in ``values``."""

    def __init__(self) -> None:
        super().__init__("fake", "2", ["ttl"])
