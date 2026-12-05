"""Settings section ``cache`` of launchwright-cache. Keys take snake or camel case."""

from launchwright.kernel import ManagerConfig, SectionModel
from pydantic import ConfigDict, Field
from pydantic.alias_generators import to_camel


class CacheSettings(ManagerConfig, SectionModel):
    """``default`` names the default driver. ``drivers.<name>`` holds the config of each driver."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    default: str = "memory"
    warn_interval_ms: int = Field(default=60_000, gt=0)
    """The shortest time between two outage warnings of one driver."""
