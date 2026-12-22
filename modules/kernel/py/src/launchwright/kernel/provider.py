"""Module providers and the dishka container."""

from __future__ import annotations

import logging
import os
import socket
import sys
from collections.abc import Iterator, Mapping, Sequence
from contextlib import contextmanager
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Any, ClassVar, Literal

import dishka
from dishka import Scope, from_context, provide
from pydantic import BaseModel

from .apps import App, AppProcess, Target, load_apps, select_app
from .boot import BootContext
from .clock import Clock, SystemClock
from .errors import BootError, LaunchwrightError
from .events import EventBus
from .health import HealthRegistry
from .lifecycle import Lifecycle
from .logger import DEFAULT_REDACT, LEVELS, JsonFormatter, json_logger
from .settings import KernelSettings, Settings
from .stamp import Stamp, project_root, project_stamp

Lifetime = Literal["singleton", "scoped", "transient", "instance"]


class Provider(dishka.Provider):
    """A module's dishka provider.

    ``name`` is the module name. ``requires`` names the providers that boot first.
    With ``section`` and ``settings_model`` set, ``make_container`` validates that section at
    boot and provides the model instance at APP scope. ``register`` of every provider runs
    first and may add boot rules. ``boot`` runs once, in ``requires`` order, and fails fast
    (for example with ``Manager.check_drivers``). ``make_sync_container`` resolves the types in
    ``eager`` at start, so a bad config fails there and not at the first ``get``.
    """

    name: ClassVar[str] = ""
    requires: ClassVar[tuple[str, ...]] = ()
    section: ClassVar[str | None] = None
    settings_model: ClassVar[type[BaseModel] | None] = None
    eager: ClassVar[tuple[Any, ...]] = ()

    def register(self, app: BootContext) -> None:
        return None

    def boot(self, settings: Settings) -> None:
        return None


class KernelProvider(dishka.Provider):
    """Provides settings, ``Stamp``, ``EventBus``, ``Clock`` and the logger at APP scope."""

    scope = Scope.APP
    settings = from_context(provides=Settings)
    kernel_settings = from_context(provides=KernelSettings)
    stamp = from_context(provides=Stamp)

    @provide
    def events(self) -> EventBus:
        return EventBus()

    @provide
    def clock(self) -> Clock:
        return SystemClock()

    @provide
    def logger(self, kernel: KernelSettings, stamp: Stamp) -> logging.Logger:
        return json_logger(level=kernel.log_level, bindings={"release": stamp.release})


@dataclass(frozen=True)
class Binding:
    """One provided type, its lifetime and the provider that bound it last.

    ``decorated_by`` names the provider of each dishka ``decorate`` of the type, in order.
    """

    token: str
    lifetime: Lifetime
    bound_by: str
    decorated_by: tuple[str, ...] = ()


def provider_name(p: dishka.Provider) -> str:
    name = getattr(p, "name", "")
    return name if isinstance(name, str) and name else type(p).__name__


def _token(hint: Any) -> str:
    module = getattr(hint, "__module__", None)
    qualname = getattr(hint, "__qualname__", None)
    return f"{module}.{qualname}" if module and qualname else repr(hint)


def bindings(providers: Sequence[dishka.Provider]) -> list[Binding]:
    """List what the providers bind. A later provider wins, as in the container."""
    rows: dict[str, Binding] = {}
    for p in providers:
        by = provider_name(p)
        for factory in p.factories:
            lifetime: Lifetime
            if not factory.cache:
                lifetime = "transient"
            elif factory.scope in (Scope.RUNTIME, Scope.APP):
                lifetime = "singleton"
            else:
                lifetime = "scoped"
            token = _token(factory.provides.type_hint)
            rows[token] = Binding(token, lifetime, by)
        for var in p.context_vars:
            token = _token(var.provides.type_hint)
            rows[token] = Binding(token, "instance", by)
        for decorator in p.decorators:
            row = rows.get(_token(decorator.provides.type_hint))
            if row is not None:
                rows[row.token] = replace(row, decorated_by=(*row.decorated_by, by))
    return list(rows.values())


def boot_order(providers: Sequence[dishka.Provider]) -> list[Provider]:
    """Order the kernel providers so that each one follows the providers it requires."""
    modules = [p for p in providers if isinstance(p, Provider)]
    by_name = {provider_name(p): p for p in modules}
    ordered: list[Provider] = []
    done: set[int] = set()
    visiting: list[str] = []

    def visit(p: Provider) -> None:
        name = provider_name(p)
        if id(p) in done:
            return
        if name in visiting:
            chain = " -> ".join([*visiting[visiting.index(name) :], name])
            raise BootError(
                "kernel.provider.cycle",
                f"providers require each other: {chain}",
                module=name,
            )
        visiting.append(name)
        for required in p.requires:
            if required == "kernel":
                continue
            dependency = by_name.get(required)
            if dependency is None:
                raise BootError(
                    "kernel.provider.missing",
                    f"provider '{name}' requires '{required}', which is not installed",
                    module=name,
                    context={"requires": required},
                )
            visit(dependency)
        visiting.pop()
        done.add(id(p))
        ordered.append(p)

    for p in modules:
        visit(p)
    return ordered


def load_stamp(
    settings: Mapping[str, Any],
    *,
    environ: Mapping[str, str] | None = None,
    root: Path | None = None,
) -> Stamp:
    """Section ``stamp`` of ``settings``, else ``project_stamp`` over the build variables of
    ``environ`` (default: the process environment) and ``root`` (default: the project root of
    the current folder). Raises ``kernel.settings.invalid`` or ``kernel.stamp.invalid``.
    """
    if "stamp" in settings:
        store = settings if isinstance(settings, Settings) else Settings(settings)
        return store.section("stamp", Stamp)
    return project_stamp(
        root if root is not None else project_root(Path.cwd()),
        environ if environ is not None else os.environ,
    )


def log_app_start(stamp: Stamp, level: str = "info") -> None:
    """Write the line ``app.start`` with ``version`` and ``release`` to stderr.

    The logger is a private one, so the ``launchwright`` logger and its handlers stay as they are.
    """
    log = logging.Logger("launchwright.app", LEVELS[level])
    handler = logging.StreamHandler(sys.stderr)
    handler.setFormatter(JsonFormatter(DEFAULT_REDACT, {"release": stamp.release}))
    log.addHandler(handler)
    log.info("app.start", extra={"version": stamp.version})


@dataclass(frozen=True)
class AppProviders:
    """The providers of one app or process: those it wires (``kept``) and the module providers
    that it leaves out (``left``)."""

    app: App
    process: AppProcess | None
    kept: list[dishka.Provider]
    left: list[Provider]


def _with_requirements(
    providers: Sequence[dishka.Provider], modules: Sequence[str]
) -> tuple[str, ...]:
    """``modules`` and every passed module that a provider of them requires, in that order. A
    requirement with no passed provider stays out, so the boot names it."""
    by_name = {p.name: p for p in providers if isinstance(p, Provider) and p.name}
    out = list(modules)
    for module in out:
        for required in by_name[module].requires if module in by_name else ():
            if required in by_name and required not in out:
                out.append(required)
    return tuple(out)


def split_providers(
    providers: Sequence[dishka.Provider], modules: Sequence[str]
) -> tuple[list[dishka.Provider], list[Provider]]:
    """The providers that an app wires, and the module providers that it leaves out. A provider
    without a module name is always wired."""
    kept: list[dishka.Provider] = []
    left: list[Provider] = []
    for p in providers:
        if isinstance(p, Provider) and p.name and p.name not in modules:
            left.append(p)
        else:
            kept.append(p)
    return kept, left


def _require_providers(app: App, modules: Sequence[str], kept: Sequence[dishka.Provider]) -> None:
    passed = {provider_name(p) for p in kept if isinstance(p, Provider)}
    for module in modules:
        if module != "kernel" and module not in passed:
            raise BootError(
                "kernel.module.not_in_app",
                f"app '{app.name}' lists module '{module}', but no provider of it was passed;"
                f" pass its provider, or remove it from apps.{app.name}.modules",
                module=module,
                key=f"apps.{app.name}.modules",
                context={"app": app.name, "module": module},
            )


def app_providers(name: str, providers: Sequence[dishka.Provider], root: Path) -> AppProviders:
    """Select the providers of ``name`` (``<app>`` or ``<app>.<process>``) from
    ``<root>/contracts/apps.json``: the modules of the process when it has ``modules``, else
    those of the app, with every passed module that one of them requires.

    Raises ``kernel.apps.unknown``, ``kernel.apps.runtime`` for an app that does not run
    Python, and ``kernel.module.not_in_app`` for a listed module with no passed provider.
    """
    selected, process = select_app(load_apps(root), name)
    if selected.runtime != "python":
        raise LaunchwrightError(
            "kernel.apps.runtime",
            f"app '{selected.name}' has runtime '{selected.runtime}', not 'python'",
            context={"app": selected.name, "runtime": selected.runtime},
        )
    modules = _with_requirements(providers, selected.modules_of(process))
    kept, left = split_providers(providers, modules)
    _require_providers(selected, modules, kept)
    return AppProviders(selected, process, kept, left)


def make_container(
    providers: Sequence[dishka.Provider],
    settings: Mapping[str, Any],
    *,
    app: str | None = None,
    env_file: str = ".env",
    environ: Mapping[str, str] | None = None,
    root: Path | None = None,
    announce: bool = True,
) -> dishka.AsyncContainer:
    """Validate settings, boot the providers in ``requires`` order, and build the container.

    ``app`` (``<app>`` or ``<app>.<process>``) keeps only the providers of that app, as
    ``app_providers`` selects them from ``contracts/apps.json`` under ``root``. A type of a
    module outside the app then raises dishka's ``NoFactoryError``.
    ``settings`` maps a section name to its values. The container provides it as ``Settings``.
    Section ``stamp`` comes from ``load_stamp`` with ``environ`` and ``root``, and the container
    provides it as ``Stamp``. It provides ``Target`` too: the app and process of ``app`` and
    the host name, with no app when ``app`` is None. After the boot, one line ``app.start`` goes
    to stderr. A CLI command passes ``announce=False``, because it is no app.
    A boot failure raises ``BootError`` with the module, the key and ``env_file``.
    A later provider overrides an earlier binding of the same type.
    ``register`` of every provider runs first, then the boot rules, then each ``boot``. The
    environment is the one that ``env_file`` names (``.env.<env>``). In an environment of
    ``kernel.deployedEnvs``, ``Manager.check_drivers`` refuses a local driver. The container
    provides the ``Lifecycle``, the ``BootContext`` and its ``HealthRegistry`` at APP scope.
    """
    target = Target(host=socket.gethostname())
    if app is not None:
        root = root if root is not None else project_root(Path.cwd())
        chosen = app_providers(app, providers, root)
        providers = chosen.kept
        process = chosen.process.name if chosen.process is not None else None
        target = Target(chosen.app.name, process, target.host)
    given = settings if isinstance(settings, Settings) else Settings(settings, env_file=env_file)
    stamp = load_stamp(given, environ=environ, root=root)
    store = Settings({**given, "stamp": stamp.section()}, env_file=given.env_file)
    kernel = KernelProvider()
    kernel_settings = store.section("kernel", KernelSettings)
    lifecycle = Lifecycle()
    ordered = boot_order(providers)
    provided = {b.token for b in bindings([kernel, *providers])} | {
        _token(p.settings_model) for p in ordered if p.settings_model is not None
    }
    health = HealthRegistry()
    boot = BootContext(
        store, kernel_settings, lifecycle, lambda kind: _token(kind) in provided, health, target
    )
    context: dict[Any, Any] = {
        Settings: store,
        KernelSettings: kernel_settings,
        Stamp: stamp,
        Target: target,
        Lifecycle: lifecycle,
        BootContext: boot,
        HealthRegistry: health,
    }
    kernel.from_context(provides=Lifecycle, scope=Scope.APP)
    kernel.from_context(provides=Target, scope=Scope.APP)
    kernel.from_context(provides=HealthRegistry, scope=Scope.APP)
    kernel.from_context(provides=BootContext, scope=Scope.APP)
    for p in ordered:
        with boot.binding(provider_name(p)), _located(p, store):
            p.register(boot)
    boot.check_rules()
    with boot.booting():
        for p in ordered:
            if p.section is not None and p.settings_model is not None:
                context[p.settings_model] = store.section(p.section, p.settings_model)
                kernel.from_context(provides=p.settings_model, scope=Scope.APP)
            with _located(p, store):
                p.boot(store)
    lifecycle.mark_booted()
    if announce:
        log_app_start(stamp, kernel_settings.log_level)
    return dishka.make_async_container(kernel, *providers, context=context)


@contextmanager
def _located(p: Provider, store: Settings) -> Iterator[None]:
    """Raise a framework error of the block as ``BootError`` with the module and env file."""
    try:
        yield
    except BootError as e:
        raise e.locate(module=provider_name(p), env_file=store.env_file) from e
    except LaunchwrightError as e:
        raise BootError(
            e.code,
            e.message,
            module=provider_name(p),
            env_file=store.env_file,
            context=e.context,
        ) from e


async def stop_container(container: dishka.AsyncContainer) -> None:
    """Stop an app: the lame-duck window and the drain of its ``Lifecycle``
    (``kernel.lifecycle``), then ``close()`` of the container. The container closes after a
    failed drain too, and the drain error goes up."""
    lifecycle = await container.get(Lifecycle)
    try:
        times = (await container.get(KernelSettings)).lifecycle
        log = await container.get(logging.Logger)
        await lifecycle.drain(times, log, await container.get(Clock))
    finally:
        await container.close()
        lifecycle.state = "stopped"
