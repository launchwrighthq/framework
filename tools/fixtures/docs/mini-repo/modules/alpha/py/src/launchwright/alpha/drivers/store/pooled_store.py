from launchwright.kernel import BaseDriver


class PooledStoreDriver(BaseDriver):
    """A store that shares one pool between callers. One class serves several names."""

    def __init__(self, name: str = "pooled-store") -> None:
        super().__init__(name, "2", [])
