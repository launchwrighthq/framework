"""Module sections and the product settings model, filled from the env slice of one process."""

from __future__ import annotations

import sys
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, cast

from launchwright.kernel import LaunchwrightError
from launchwright.kernel.settings import validation_errors
from pydantic import BaseModel, ValidationError

if TYPE_CHECKING:
    from launchwright.env.services.apps import AppTarget


@dataclass(frozen=True)
class EnvRef:
    """A section value that comes from the env key ``key``, for example ``EnvRef("DATABASE_URL")``.

    A key with no value in the slice leaves the field out, so the section model default applies.
    So does a declared key that is not ``required`` when the slice does not hold it, or holds it
    with an empty value: an empty key in an env file means "not set".
    """

    key: str


class NoProduct(BaseModel):
    """The product settings of a load without a product model: no fields."""


_ABSENT = object()


@dataclass(frozen=True)
class SliceRule:
    """``holds``: the key is in the process slice. ``optional``: a declared key, not required."""

    holds: Callable[[str], bool]
    optional: Callable[[str], bool]


def _resolve(value: object, values: Mapping[str, str], rule: SliceRule, at: str) -> object:
    if isinstance(value, EnvRef):
        if not rule.holds(value.key):
            if rule.optional(value.key):
                return _ABSENT
            raise LaunchwrightError(
                "env.settings.not_in_slice",
                f"setting {at} reads env key {value.key}, which is outside the process slice",
                context={"setting": at, "key": value.key},
            )
        found = values.get(value.key)
        if found is None or (found == "" and rule.optional(value.key)):
            return _ABSENT
        return found
    if isinstance(value, Mapping):
        out = {k: _resolve(v, values, rule, f"{at}.{k}") for k, v in value.items()}
        return {k: v for k, v in out.items() if v is not _ABSENT}
    if isinstance(value, list):
        items = [_resolve(v, values, rule, f"{at}.{i}") for i, v in enumerate(value)]
        return [v for v in items if v is not _ABSENT]
    return value


def fill_sections(
    sections: Mapping[str, Any],
    target: AppTarget,
    values: Mapping[str, str],
    rule: SliceRule,
) -> dict[str, Any]:
    """The sections with each ``EnvRef`` replaced by its value.

    A section of a project module that the app does not start is left out. An ``EnvRef`` to a
    key outside the slice raises ``env.settings.not_in_slice``, unless the key is optional.
    """
    out: dict[str, Any] = {}
    for name, section in sections.items():
        if name in target.project_modules and name not in target.modules:
            continue
        out[name] = _resolve(section, values, rule, name)
    return out


def _check_sources(model: type[BaseModel]) -> None:
    """Refuses a pydantic-settings ``BaseSettings`` model that reads more than its init values.

    A model can only subclass ``BaseSettings`` after ``pydantic_settings`` is imported, so a
    process without that package never imports it here.
    """
    settings = sys.modules.get("pydantic_settings")
    base = getattr(settings, "BaseSettings", None)
    if base is None or not issubclass(model, base):
        return
    init, env, dotenv, secrets = object(), object(), object(), object()
    sources = cast(Any, model).settings_customise_sources(
        model,
        init_settings=init,
        env_settings=env,
        dotenv_settings=dotenv,
        file_secret_settings=secrets,
    )
    if isinstance(sources, tuple) and len(sources) == 1 and sources[0] is init:
        return
    raise LaunchwrightError(
        "env.product.sources",
        f"product settings {model.__name__} read sources beyond the env slice: return "
        "(init_settings,) from settings_customise_sources, or subclass pydantic BaseModel",
        context={"model": model.__name__},
    )


def fill_product[M: BaseModel](model: type[M], values: Mapping[str, str]) -> M:
    """The product settings: each field reads the key of its alias or its upper-case name.

    Raises ``env.product.sources`` for a ``BaseSettings`` model with a source beside the init
    values, and ``env.settings.invalid`` with the failing fields and no value.
    """
    _check_sources(model)
    data: dict[str, str] = {}
    for name, info in model.model_fields.items():
        field_name = info.alias or name
        key = field_name.upper()
        if key in values:
            data[field_name] = values[key]
    try:
        return model.model_validate(data)
    except ValidationError as error:
        errors = validation_errors(model.__name__, error)
        raise LaunchwrightError(
            "env.settings.invalid",
            f"invalid product setting: {errors[0]['key']} {errors[0]['msg']}",
            context={"errors": errors},
        ) from error
