"""The public API of launchwright-env: the env.toml registry, env slices and the settings loader."""

from launchwright.env.provider import EnvProvider
from launchwright.env.services.apps import (
    AppTarget,
    contract_environments,
    contract_sections,
    resolve_target,
)
from launchwright.env.services.envfile import parse_env_text, read_env_file
from launchwright.env.services.loader import LoadedSettings, load_settings
from launchwright.env.services.registry import (
    BUILD_KEYS,
    EnvFamily,
    EnvKey,
    EnvKeyType,
    EnvRegistry,
    EnvRegistryError,
    declared_key,
    family_key,
    family_member,
    key_in_environment,
    load_env_registry,
    slice_env,
)
from launchwright.env.services.sections import EnvRef, NoProduct
from launchwright.env.services.slice import module_env_file, slice_process
from launchwright.env.settings import EnvSettings

__all__ = [
    "BUILD_KEYS",
    "AppTarget",
    "EnvFamily",
    "EnvKey",
    "EnvKeyType",
    "EnvProvider",
    "EnvRef",
    "EnvRegistry",
    "EnvRegistryError",
    "EnvSettings",
    "LoadedSettings",
    "NoProduct",
    "contract_environments",
    "contract_sections",
    "declared_key",
    "family_key",
    "family_member",
    "key_in_environment",
    "load_env_registry",
    "load_settings",
    "module_env_file",
    "parse_env_text",
    "read_env_file",
    "resolve_target",
    "slice_env",
    "slice_process",
]
