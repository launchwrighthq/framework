"""Managers: one per driver kind, with a default driver, named drivers and ``extend()``."""

from __future__ import annotations

from collections.abc import Callable, Mapping
from typing import Any, ClassVar, Self

from pydantic import BaseModel, ValidationError

from .boot import current_boot
from .driver import Driver
from .errors import BootError, LaunchwrightError, MissingKeyError
from .settings import validation_errors
from .sync import SyncRunner
from .sync_view import Sync, to_sync

type DriverFactory[D: Driver] = Callable[[dict[str, Any]], D]


class ManagerConfig(BaseModel):
    """The config of one manager: the default driver name and the config of each driver."""

    default: str
    drivers: dict[str, dict[str, Any]] = {}


class Manager[D: Driver]:
    """Builds and caches drivers of one kind.

    A subclass sets ``kind`` and ``drivers``. ``required_capabilities`` names the capabilities
    that every configured driver must support. A driver entry with the key ``driver`` uses the
    factory of that driver, so ``drivers.media = {"driver": "s3", ...}`` is a second s3 driver.
    """

    kind: ClassVar[str]
    drivers: ClassVar[dict[str, DriverFactory[Any]]]
    required_capabilities: ClassVar[tuple[str, ...]] = ()

    def __init__(self, config: ManagerConfig | Mapping[str, Any]) -> None:
        cls = type(self)
        if not getattr(cls, "kind", None) or not isinstance(getattr(cls, "drivers", None), dict):
            raise LaunchwrightError(
                "kernel.manager.invalid",
                f"{cls.__name__} must set the class attributes 'kind' and 'drivers'",
                context={"manager": cls.__name__},
            )
        self.config = (
            config if isinstance(config, ManagerConfig) else ManagerConfig.model_validate(config)
        )
        self._factories: dict[str, DriverFactory[D]] = dict(cls.drivers)
        self._cache: dict[str, D] = {}

    def driver(self, name: str | None = None) -> D:
        """Return the named driver, or the default driver. Each driver is built once."""
        name = name or self.config.default
        cached = self._cache.get(name)
        if cached is not None:
            return cached
        built = self._construct(name, dict(self.config.drivers.get(name, {})))
        self._cache[name] = built
        return built

    def build(self, name: str, /, **overrides: Any) -> D:
        """Return a new driver from the configured settings of ``name`` with ``overrides`` on top.

        The merge replaces top-level keys. The manager does not cache or close the driver: the
        caller owns it. ``driver(name)`` is unaffected. The errors are those of ``driver``.
        """
        return self._construct(name, {**self.config.drivers.get(name, {}), **overrides})

    def factory_name(self, name: str) -> str:
        """The factory that driver entry ``name`` uses: its ``driver`` key, else ``name``."""
        chosen = self.config.drivers.get(name, {}).get("driver")
        return chosen if isinstance(chosen, str) else name

    def _construct(self, name: str, cfg: dict[str, Any]) -> D:
        chosen = cfg.pop("driver", None)
        source = chosen if isinstance(chosen, str) else name
        factory = self._factories.get(source)
        if factory is None:
            raise LaunchwrightError(
                "kernel.driver.unknown",
                f"{self.kind} has no driver '{source}'",
                context={"kind": self.kind, "driver": source, "known": sorted(self._factories)},
            )
        prefix = f"{self.kind}.drivers.{name}"
        try:
            return factory(cfg)
        except KeyError as e:
            key = f"{prefix}.{e.args[0]}" if e.args else prefix
            raise MissingKeyError(
                "kernel.driver.key.missing",
                f"{self.kind} driver '{name}' needs the config key {key}, which is not set",
                module=self.kind,
                key=key,
            ) from e
        except ValidationError as e:
            errors = validation_errors(prefix, e)
            unknown = any(i["type"] == "extra_forbidden" for i in e.errors(include_input=False))
            raise BootError(
                "config.key.unknown" if unknown else "kernel.driver.config",
                f"{self.kind} driver '{name}' has invalid config: {errors[0]['msg']}",
                module=self.kind,
                key=errors[0]["key"],
                context={"errors": errors},
            ) from e

    def extend(self, name: str, factory: DriverFactory[D]) -> Self:
        """Add or replace a driver on this manager. The class stays unchanged."""
        self._factories[name] = factory
        self._cache.pop(name, None)
        return self

    def sync(self, runner: SyncRunner | None = None) -> Sync[Self]:
        """``to_sync(self)``, a sync view for a worker without an event loop.
        A driver call goes through its own view: ``to_sync(manager.driver()).list(prefix)``."""
        return to_sync(self, runner=runner)

    def check_drivers(self) -> None:
        """Build the default driver and every configured driver, and check capabilities.

        Call it at boot so that a missing key or capability fails before the first call. In the
        boot of ``make_container`` (``current_boot``) of a deployed environment, a local driver
        such as ``fake`` raises ``kernel.driver.local``, unless the driver sets
        ``allows_replica_local``. Outside a boot, wrap the call in ``BootContext.booting()`` for
        the same rule.
        """
        policy = current_boot()
        names = [self.config.default, *(n for n in self.config.drivers if n != self.config.default)]
        for name in names:
            is_default = name == self.config.default
            key = f"{self.kind}.default" if is_default else f"{self.kind}.drivers.{name}"
            source = self.factory_name(name)
            if source not in self._factories:
                raise BootError(
                    "kernel.driver.unknown",
                    f"{self.kind} has no driver '{source}'",
                    module=self.kind,
                    key=key,
                    context={"known": sorted(self._factories)},
                )
            built = self.driver(name)
            replica_local = getattr(built, "allows_replica_local", False) is True
            if policy is not None and not policy.allows_driver(
                self.kind, source, replica_local=replica_local
            ):
                raise BootError(
                    "kernel.driver.local",
                    f"{self.kind} selects driver '{source}', which is for local and test runs"
                    f" only, in the deployed environment '{policy.env}'; choose a real driver,"
                    f" or add '{self.kind}.{source}' to kernel.allowLocalDrivers",
                    module=self.kind,
                    key=key,
                    context={"driver": source, "env": policy.env},
                )
            for cap in self.required_capabilities:
                if not built.supports(cap):
                    raise BootError(
                        "kernel.driver.capability",
                        f"{self.kind} driver '{name}' lacks the capability '{cap}'",
                        module=self.kind,
                        key=f"{self.kind}.drivers.{name}",
                        context={"capability": cap},
                    )
