"""Settings section ``testing`` of launchwright-testing."""

from typing import ClassVar

from launchwright.kernel import SectionModel


class TestingSettings(SectionModel):
    """The run seed and a worker count override. ``None`` lets the runner decide."""

    ts_keys = frozenset(
        {
            "binaries",
            "buckets",
            "exclude",
            "names",
            "passEnv",
            "placement",
            "rules",
            "services",
            "servicesLockWaitMs",
            "servicesWaitSeconds",
            "skeletons",
            "targets",
            "tiers",
            "timeouts",
            "workerCaps",
            "workerFormula",
        }
    )

    __test__: ClassVar[bool] = False

    seed: int | None = None
    workers: int | None = None
