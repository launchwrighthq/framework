"""The dishka provider of launchwright-lab."""

from launchwright.kernel import Provider
from launchwright.lab.settings import LabSettings


class LabProvider(Provider):
    """Checks section ``lab`` at boot and provides ``LabSettings`` at APP scope."""

    name = "lab"
    section = "lab"
    settings_model = LabSettings
