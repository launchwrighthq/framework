"""Settings: the config sections a project passes to the kernel, read by section."""

from __future__ import annotations

from collections.abc import Iterator, Mapping
from types import MappingProxyType
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, ValidationError
from pydantic.alias_generators import to_camel

from .errors import BootError
from .services.config_keys import SectionModel, closest_key, known_keys


class KernelSyncSettings(SectionModel):
    """Section ``kernel.sync``. ``timeoutSeconds`` limits each blocking call."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    timeout_seconds: float | None = Field(default=None, gt=0)


class KernelLifecycleSettings(SectionModel):
    """Section ``kernel.lifecycle``: the times of a stop in milliseconds."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    lame_duck_ms: int = Field(default=5_000, ge=0)
    drain_ms: int = Field(default=20_000, gt=0)


DriverEntry = Annotated[str, StringConstraints(pattern=r"^[a-z0-9_.-]+\.[a-z0-9_-]+$")]


class KernelSettings(SectionModel):
    """The kernel's own section, ``kernel``. The keys are those of the TS ``kernelConfig``."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)
    ts_keys = frozenset({"role", "remoteDb"})

    log_level: Literal["debug", "info", "warn", "error"] = "info"
    lifecycle: KernelLifecycleSettings = KernelLifecycleSettings()
    deployed_envs: tuple[str, ...] = ()
    local_drivers: tuple[str, ...] = ("fake", "log", "memory")
    allow_local_drivers: tuple[DriverEntry, ...] = ()
    sync: KernelSyncSettings = KernelSyncSettings()


def validation_errors(prefix: str, error: ValidationError) -> list[dict[str, str]]:
    """List the failing keys of a pydantic error as dotted paths. Values are never included."""
    return [
        {"key": ".".join([prefix, *(str(part) for part in item["loc"])]), "msg": item["msg"]}
        for item in error.errors(include_input=False, include_url=False)
    ]


def unknown_key_error(
    section: str, model: type[BaseModel], error: ValidationError, env_file: str
) -> BootError | None:
    """``config.key.unknown`` for the first key that ``model`` does not declare, naming the key,
    the section and the closest known key. None when no error is about an unknown key."""
    errors = error.errors(include_input=False)
    item = next((i for i in errors if i["type"] == "extra_forbidden"), None)
    if item is None:
        return None
    *path, name = item["loc"]
    key = ".".join([section, *(str(p) for p in item["loc"])])
    closest = closest_key(str(name), known_keys(model, path))
    full = None if closest is None else ".".join([section, *(str(p) for p in path), closest])
    hint = "it has no keys" if full is None else f'the closest known key is "{full}"'
    return BootError(
        "config.key.unknown",
        f'unknown key of section "{section}"; {hint}. Remove it or fix its name',
        module=section,
        key=key,
        env_file=env_file,
        context={"section": section, "closest": full},
    )


class Settings(Mapping[str, Any]):
    """A read-only mapping of config sections. ``section()`` validates one with pydantic."""

    def __init__(self, data: Mapping[str, Any], *, env_file: str = ".env") -> None:
        self._data: Mapping[str, Any] = MappingProxyType(dict(data))
        self.env_file = env_file

    def __getitem__(self, name: str) -> Any:
        return self._data[name]

    def __iter__(self) -> Iterator[str]:
        return iter(self._data)

    def __len__(self) -> int:
        return len(self._data)

    def section[M: BaseModel](self, name: str, model: type[M]) -> M:
        """Validate section ``name``. A missing section validates as an empty mapping."""
        raw = self._data.get(name, {})
        if not isinstance(raw, Mapping):
            raise BootError(
                "kernel.settings.invalid",
                f"settings section '{name}' must be a mapping",
                module=name,
                key=name,
                env_file=self.env_file,
            )
        try:
            return model.model_validate(dict(raw))
        except ValidationError as e:
            unknown = unknown_key_error(name, model, e, self.env_file)
            if unknown is not None:
                raise unknown from e
            errors = validation_errors(name, e)
            first = errors[0]
            raise BootError(
                "kernel.settings.invalid",
                f"invalid setting: {first['msg']}",
                module=name,
                key=first["key"],
                env_file=self.env_file,
                context={"errors": errors},
            ) from e
