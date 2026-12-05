"""A store over the open protocol. It needs a network."""

from pydantic import BaseModel

from launchwright.kernel import BaseDriver


class OpenStoreConfig(BaseModel):
    """Config of the `open-store` driver."""

    url: str


class OpenStoreDriver(BaseDriver):
    """Sends each call as one request."""

    def __init__(self, config: OpenStoreConfig) -> None:
        super().__init__("open-store", "2", [])
        self.config = config
