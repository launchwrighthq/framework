"""The base model of a driver config. The keys are camelCase, as in the TS config."""

from __future__ import annotations

from pydantic import BaseModel, ConfigDict
from pydantic.alias_generators import to_camel


class DriverConfig(BaseModel):
    """A driver config. It takes ``baseUrl`` and ``base_url``. An unknown key is an error."""

    model_config = ConfigDict(
        alias_generator=to_camel, populate_by_name=True, extra="forbid", frozen=True
    )
