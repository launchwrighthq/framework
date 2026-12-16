"""Settings section ``lab`` of launchwright-lab. It mirrors ``config.mts``, key for key."""

from typing import Annotated

from launchwright.kernel import SectionModel
from launchwright.lab.services.models import SLUG_PATTERN
from pydantic import ConfigDict, Field, StringConstraints
from pydantic.alias_generators import to_camel

DeviceName = Annotated[str, StringConstraints(pattern=SLUG_PATTERN)]


class DeviceSettings(SectionModel):
    """One device frame: the viewport in CSS pixels and the device pixel ratio."""

    model_config = ConfigDict(extra="forbid")

    width: int = Field(gt=0)
    height: int = Field(gt=0)
    scale: float = Field(gt=0)


DEFAULT_DEVICES: dict[str, DeviceSettings] = {
    "phone": DeviceSettings(width=390, height=844, scale=3),
    "tablet": DeviceSettings(width=820, height=1180, scale=2),
    "desktop": DeviceSettings(width=1440, height=900, scale=1),
}


class KitSettings(SectionModel):
    """The Kit section of the Lab app: project CSS files that every Kit frame loads."""

    model_config = ConfigDict(extra="forbid")

    css: list[Annotated[str, StringConstraints(min_length=1)]] = []


class LabSettings(SectionModel):
    """The ``lab`` section. ``devices`` adds devices and replaces a default of the same name."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    devices: dict[DeviceName, DeviceSettings] = {}
    serve: list[str] = [
        "lab/",
        "apps/*/src/",
        "brand/",
        "docs/specs/",
        "node_modules/@fontsource*/",
    ]
    max_file_bytes: int = Field(default=5_000_000, gt=0)
    judge_profile: str | None = Field(default=None, min_length=1)
    client: str = Field(default="apps/client/vite.config.ts", min_length=1)
    port: int = Field(default=4801, ge=1, le=65_535)
    body_max_bytes: int = Field(default=1_000_000, gt=0)
    apps: list[Annotated[str, StringConstraints(min_length=1)]] = ["apps/console/vite.config.ts"]
    kit: KitSettings = KitSettings()

    def all_devices(self) -> dict[str, DeviceSettings]:
        """The default devices with the configured devices over them, by name."""
        return {**DEFAULT_DEVICES, **self.devices}
