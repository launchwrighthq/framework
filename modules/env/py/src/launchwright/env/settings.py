"""Settings section ``env`` of launchwright-env."""

from pydantic import BaseModel, Field


class EnvSettings(BaseModel):
    """The env.toml files to merge, in order, and the variable that names the environment.

    The project file comes last. ``load_settings`` reads the file ``.env.<environment>``.
    """

    files: list[str] = ["env.toml"]
    selector: str = Field(default="LW_ENV", pattern=r"^[A-Z][A-Z0-9_]*$")
