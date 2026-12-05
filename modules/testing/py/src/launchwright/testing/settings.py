"""Settings section ``testing`` of launchwright-testing."""

from typing import ClassVar

from pydantic import BaseModel


class TestingSettings(BaseModel):
    """The run seed and a worker count override. ``None`` lets the runner decide."""

    __test__: ClassVar[bool] = False

    seed: int | None = None
    workers: int | None = None
