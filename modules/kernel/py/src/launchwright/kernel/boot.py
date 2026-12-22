"""Boot rules and the local-driver rule of a deployed environment, as in the TS kernel."""

from __future__ import annotations

from collections.abc import Callable, Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
from typing import Any

from .apps import Target
from .errors import BootError, LaunchwrightError
from .health import HealthRegistry
from .lifecycle import Lifecycle
from .settings import KernelSettings, Settings


@dataclass(frozen=True)
class RuleFinding:
    """A refusal of a boot rule that names the config key."""

    key: str
    reason: str


type BootRuleCheck = Callable[[BootContext], RuleFinding | str | None]

_BOOTING: ContextVar[BootContext | None] = ContextVar("launchwright_booting", default=None)


def environment_of(env_file: str) -> str | None:
    """The environment that an env file names: ``.env.production`` gives ``production``."""
    prefix = ".env."
    return env_file[len(prefix) :] if env_file.startswith(prefix) else None


class BootContext:
    """What ``Provider.register`` and a boot rule read. ``make_container`` provides it.
    ``target`` names the app and the process that the container runs."""

    def __init__(
        self,
        settings: Settings,
        kernel: KernelSettings,
        lifecycle: Lifecycle,
        has: Callable[[Any], bool],
        health: HealthRegistry | None = None,
        target: Target | None = None,
    ) -> None:
        self.settings = settings
        self.kernel = kernel
        self.lifecycle = lifecycle
        self.health = health if health is not None else HealthRegistry()
        self.target = target if target is not None else Target()
        self.env = environment_of(settings.env_file)
        self._has = has
        self._rules: dict[str, tuple[str, BootRuleCheck]] = {}
        self._binder = "kernel"

    @property
    def deployed(self) -> bool:
        """True when the environment is in ``kernel.deployedEnvs``."""
        return self.env is not None and self.env in self.kernel.deployed_envs

    def allows_driver(self, kind: str, driver: str, *, replica_local: bool = False) -> bool:
        """False when a deployed environment refuses ``driver`` of ``kind``: the name is in
        ``kernel.localDrivers``, ``<kind>.<driver>`` is not in ``kernel.allowLocalDrivers``, and the
        driver is not a deliberate per-replica cache (``replica_local``, from
        ``Driver.allows_replica_local``)."""
        if not self.deployed or replica_local:
            return True
        allowed = f"{kind}.{driver}" in self.kernel.allow_local_drivers
        return driver not in self.kernel.local_drivers or allowed

    def has(self, kind: Any) -> bool:
        """True when a provider of the container gives ``kind``."""
        return self._has(kind)

    def boot_rule(self, name: str, check: BootRuleCheck) -> None:
        """Add a check that runs after every ``register`` and before the first ``boot``.
        Raises ``kernel.boot.rule.duplicate`` for a second rule of one name."""
        if name in self._rules:
            raise LaunchwrightError(
                "kernel.boot.rule.duplicate",
                f"a boot rule named '{name}' exists; give each rule its own name",
                context={"rule": name},
            )
        self._rules[name] = (self._binder, check)

    @contextmanager
    def binding(self, module: str) -> Iterator[None]:
        """Name ``module`` as the owner of the rules added inside the block."""
        self._binder = module
        try:
            yield
        finally:
            self._binder = "kernel"

    def check_rules(self) -> None:
        """Run every rule. The first finding raises ``BootError('kernel.boot.rule')``."""
        env_file = self.settings.env_file
        for name, (module, check) in self._rules.items():
            try:
                finding = check(self)
            except Exception as error:
                raise BootError(
                    "kernel.boot.rule",
                    f"boot rule '{name}' raised: {error}",
                    module=module,
                    env_file=env_file,
                    context={"rule": name},
                ) from error
            if finding is None:
                continue
            key, reason = (
                (finding.key, finding.reason)
                if isinstance(finding, RuleFinding)
                else (None, finding)
            )
            raise BootError(
                "kernel.boot.rule",
                f"boot rule '{name}' refuses the config: {reason}",
                module=module,
                key=key,
                env_file=env_file,
                context={"rule": name},
            )

    @contextmanager
    def booting(self) -> Iterator[None]:
        """Make this context the one that ``current_boot`` gives inside the block."""
        token = _BOOTING.set(self)
        try:
            yield
        finally:
            _BOOTING.reset(token)


def current_boot() -> BootContext | None:
    """The context of the boot that runs now, or None outside ``make_container``."""
    return _BOOTING.get()
