"""The dishka provider of launchwright-testing."""

from typing import ClassVar

from dishka import Scope
from launchwright.kernel import Provider
from launchwright.testing.settings import TestingSettings


class TestingProvider(Provider):
    """Validates the ``testing`` section and provides ``TestingSettings`` at APP scope."""

    __test__: ClassVar[bool] = False

    name = "testing"
    section = "testing"
    settings_model = TestingSettings
    scope = Scope.APP
