"""The model facts of ``fixtures/models.json``: the model lists of the anthropic driver and the
known rates. TS twin: ``services/model-data.mts`` and ``services/model-match.mts``. Both read the
same file and match a model id the same way."""

from __future__ import annotations

import json
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from functools import cache
from pathlib import Path

from launchwright.kernel import LaunchwrightError, module_fixture
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from pydantic.alias_generators import to_camel

from ..settings import RateSettings
from .types import DriverProfile


def match_model[T](entries: Sequence[T], model: str, id_of: Callable[[T], str]) -> T | None:
    """The entry of ``model``: the entry whose id equals it, else the entry with the longest id
    that the model id contains, else the star entry. Containment keeps a provider prefix and a
    date suffix matching: ``anthropic.claude-opus-5-5`` finds ``claude-opus-5-5``."""
    best: T | None = None
    star: T | None = None
    for e in entries:
        ident = id_of(e)
        if ident == model:
            return e
        if ident == "*":
            star = star if star is not None else e
        elif ident in model and (best is None or len(ident) > len(id_of(best))):
            best = e
    return best if best is not None else star


def lists_model(ids: Sequence[str], model: str) -> bool:
    """True when a list of model ids names ``model`` (see ``match_model``)."""
    return match_model(ids, model, lambda i: i) is not None


class _Anthropic(BaseModel):
    model_config = ConfigDict(extra="forbid", alias_generator=to_camel)

    no_disabled_thinking: list[str]
    no_disabled_thinking_above_high: list[str]
    no_forced_tool: list[str]


class _ModelFile(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    about: str
    rates_date: str = Field(alias="ratesDate", pattern=r"^\d{4}-\d{2}-\d{2}$")
    anthropic: _Anthropic
    rates: list[RateSettings]


@dataclass(frozen=True)
class ModelData:
    """The parsed model file."""

    rates_date: str
    no_disabled_thinking: tuple[str, ...]
    no_disabled_thinking_above_high: tuple[str, ...]
    no_forced_tool: tuple[str, ...]
    rates: tuple[RateSettings, ...]


def read_model_data(file: Path | None = None) -> ModelData:
    """Reads and checks the model file. Raises ``llm.models.invalid`` when it is missing, not JSON
    or of another shape."""
    path = file or module_fixture("launchwright.llm", "models.json")
    try:
        raw = _ModelFile.model_validate(json.loads(path.read_text()))
    except (OSError, ValueError, ValidationError) as exc:
        raise LaunchwrightError(
            "llm.models.invalid",
            f"The model file {path} is missing or invalid.",
            context={"file": str(path)},
        ) from exc
    return ModelData(
        raw.rates_date,
        tuple(raw.anthropic.no_disabled_thinking),
        tuple(raw.anthropic.no_disabled_thinking_above_high),
        tuple(raw.anthropic.no_forced_tool),
        tuple(raw.rates),
    )


@cache
def model_data() -> ModelData:
    """The model file of the package, read once."""
    return read_model_data()


def refuses_disabled_thinking(profile: DriverProfile, model: str) -> bool:
    """True when ``model`` refuses disabled thinking at every effort: ``always_thinks`` of the
    profile, else its flag ``no_disabled_thinking``, else the list of the model file."""
    if profile.always_thinks:
        return True
    if profile.no_disabled_thinking is not None:
        return profile.no_disabled_thinking
    return lists_model(model_data().no_disabled_thinking, model)
