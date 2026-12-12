"""``load_settings``: the settings of one app process from env.toml and its env file.

The loader is the boot entry point of a Python process, so it reads the process environment by
default, as ``load_stamp`` of the kernel does.
"""

from __future__ import annotations

import os
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, overload

from launchwright.env.services.apps import (
    AppTarget,
    contract_environments,
    contract_sections,
    resolve_target,
)
from launchwright.env.services.overlay import merge_overlay
from launchwright.env.services.registry import declared_key, key_in_environment, load_env_registry
from launchwright.env.services.sections import (
    NoProduct,
    SliceRule,
    fill_product,
    fill_sections,
)
from launchwright.env.services.slice import (
    module_env_file,
    module_names,
    reaches,
    require_modules,
    slice_keys,
    slice_process,
)
from launchwright.env.services.values import environment_name, environment_values, fill_defaults
from launchwright.env.settings import EnvSettings
from launchwright.kernel import Settings, project_root
from pydantic import BaseModel


@dataclass(frozen=True)
class LoadedSettings[M: BaseModel]:
    """The settings of one process. ``values`` is its env slice. No field prints a value."""

    app: str
    process: str
    environment: str
    env_file: str
    settings: Settings = field(repr=False)
    product: M = field(repr=False)
    values: Mapping[str, str] = field(repr=False)


def _module_files(target: AppTarget, given: Mapping[str, Path] | None) -> dict[str, Path]:
    if given is not None:
        return dict(given)
    located = {m: module_env_file(m) for m in sorted(target.project_modules)}
    return {module: path for module, path in located.items() if path is not None}


def _overlays(
    root: Path,
    sections: Mapping[str, Any] | None,
    environments: Mapping[str, Mapping[str, Any]] | None,
) -> Mapping[str, Mapping[str, Any]]:
    if environments is not None:
        return environments
    return contract_environments(root) if sections is None else {}


@overload
def load_settings[M: BaseModel](
    app_or_process: str,
    *,
    product: type[M],
    sections: Mapping[str, Any] | None = None,
    environments: Mapping[str, Mapping[str, Any]] | None = None,
    root: Path | None = None,
    environ: Mapping[str, str] | None = None,
    module_files: Mapping[str, Path] | None = None,
) -> LoadedSettings[M]: ...


@overload
def load_settings(
    app_or_process: str,
    *,
    product: None = None,
    sections: Mapping[str, Any] | None = None,
    environments: Mapping[str, Mapping[str, Any]] | None = None,
    root: Path | None = None,
    environ: Mapping[str, str] | None = None,
    module_files: Mapping[str, Path] | None = None,
) -> LoadedSettings[NoProduct]: ...


def load_settings(
    app_or_process: str,
    *,
    product: type[BaseModel] | None = None,
    sections: Mapping[str, Any] | None = None,
    environments: Mapping[str, Mapping[str, Any]] | None = None,
    root: Path | None = None,
    environ: Mapping[str, str] | None = None,
    module_files: Mapping[str, Path] | None = None,
) -> LoadedSettings[Any]:
    """The settings of ``<app>`` or ``<app>.<process>`` of ``contracts/apps.json``.

    ``sections`` holds the module sections, with an ``EnvRef`` where a value comes from an env
    key. Without ``sections``, the loader reads key ``sections`` of ``contracts/apps.json``.
    ``environments`` maps an environment to its partial sections, and the overlay of the selected
    environment merges over the sections in deep (``merge_overlay``). Without ``sections`` and
    ``environments``, the loader reads key ``environments`` of the contract; with ``sections``
    only, no overlay applies.
    Section ``env`` gives ``files`` (the env.toml files) and ``selector`` (the variable that
    names the environment, default ``LW_ENV``). A key outside the slice of the process is absent:
    an ``EnvRef`` to it leaves the field out when the key is declared and not ``required``, and
    raises ``env.settings.not_in_slice`` otherwise.
    ``module_files`` maps a module to its ``env.toml``; by default each one is found next to the
    module package. ``root`` defaults to the project root of the current folder. Each module of
    the app needs its Python package installed (``env.module.missing``). A named environment other
    than ``local`` needs its env file (``env.file.missing``), unless ``LW_ENV_FILE`` is ``none``:
    then the loader reads no env file, and the values come from the process environment.
    """
    base = project_root(Path.cwd()) if root is None else root
    variables = os.environ if environ is None else environ
    given = dict(contract_sections(base) if sections is None else sections)
    env_section = Settings(given).section("env", EnvSettings)
    target = resolve_target(base, app_or_process)
    require_modules(target)
    registry = load_env_registry([base / file for file in env_section.files])
    environment = environment_name(env_section.selector, variables)
    overlay = _overlays(base, sections, environments).get(environment)
    if overlay is not None:
        given = merge_overlay(given, overlay)
    env_file = f".env.{environment}"
    owned = module_names(_module_files(target, module_files))
    values = environment_values(registry, base, environment, variables)
    sliced = slice_process(registry, target, values, owned)
    keys = slice_keys(registry, target, owned)
    present = [key for key in keys if key_in_environment(key, environment)]
    fill_defaults(present, sliced, env_file)

    def in_slice(name: str) -> bool:
        key = declared_key(registry, name)
        return key is not None and reaches(key, target, owned)

    def optional(name: str) -> bool:
        key = declared_key(registry, name)
        return key is not None and (not key.required or not key_in_environment(key, environment))

    filled = fill_sections(given, target, sliced, SliceRule(in_slice, optional))
    return LoadedSettings(
        app=target.app,
        process=target.process,
        environment=environment,
        env_file=env_file,
        settings=Settings(filled, env_file=env_file),
        product=fill_product(product or NoProduct, sliced),
        values=sliced,
    )
