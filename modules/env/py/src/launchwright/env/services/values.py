"""The env values of one environment: env.toml, then the env file, then the process environment."""

from __future__ import annotations

import re
from collections.abc import Iterable, Mapping
from pathlib import Path

from launchwright.env.services.envfile import read_env_file
from launchwright.env.services.registry import EnvKey, EnvRegistry, declared_key
from launchwright.kernel import LaunchwrightError

ENVIRONMENT = re.compile(r"[a-z][a-z0-9_-]*")
DEFAULT_ENVIRONMENT = "local"
ENV_FILE_VARIABLE = "LW_ENV_FILE"
NO_ENV_FILE = "none"


def environment_name(selector: str, environ: Mapping[str, str]) -> str:
    """The environment that the variable ``selector`` names, default ``local``."""
    name = environ.get(selector) or DEFAULT_ENVIRONMENT
    if not ENVIRONMENT.fullmatch(name) or name == "example":
        raise LaunchwrightError(
            "env.settings.environment",
            f"{selector} must match [a-z][a-z0-9_-]* and not be example",
            context={"selector": selector},
        )
    return name


def environment_values(
    registry: EnvRegistry, root: Path, environment: str, environ: Mapping[str, str]
) -> dict[str, str]:
    """The declared values of ``environment``. A later source wins for each key.

    The sources are ``[environments.<name>]`` of env.toml, the file ``.env.<name>`` at ``root``,
    then the process environment. A key that the registry does not declare is dropped. Only
    ``local`` may lack its env file: another environment raises ``env.file.missing``.
    With ``LW_ENV_FILE=none`` in ``environ``, no env file is read and none is required: a
    container gets its values from its runtime environment.
    """
    values = dict(registry.environments.get(environment, {}))
    if environ.get(ENV_FILE_VARIABLE) != NO_ENV_FILE:
        path = root / f".env.{environment}"
        values.update(read_env_file(path, required=environment != DEFAULT_ENVIRONMENT))
    values.update(environ)
    return {name: value for name, value in values.items() if declared_key(registry, name)}


def fill_defaults(keys: Iterable[EnvKey], values: dict[str, str], env_file: str) -> None:
    """Give each key without a value its default. Raises ``env.settings.missing`` for a required
    key that has neither. The error names the keys, never a value."""
    missing: list[str] = []
    for key in keys:
        if values.get(key.name, "") != "":
            continue
        if key.default is not None:
            values[key.name] = key.default
        elif key.required:
            missing.append(key.name)
    if missing:
        raise LaunchwrightError(
            "env.settings.missing",
            f"required env keys have no value: {', '.join(missing)} (env file {env_file})",
            context={"keys": missing, "env_file": env_file},
        )
