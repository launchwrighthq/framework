"""Settings section ``env`` of launchwright-env."""

from launchwright.kernel import SectionModel
from pydantic import Field


class EnvSettings(SectionModel):
    """The env.toml files to merge, in order, and the variable that names the environment.

    The project file comes last. ``load_settings`` reads the file ``.env.<environment>``.
    """

    ts_keys = frozenset({"publicKeys", "store", "stores", "engineTimeoutMs"})

    files: list[str] = ["env.toml"]
    selector: str = Field(default="LW_ENV", pattern=r"^[A-Z][A-Z0-9_]*$")
