import json
import logging
import socket
from collections.abc import AsyncIterator, Callable
from datetime import datetime
from pathlib import Path
from typing import Any, ClassVar

import dishka
import pytest
from dishka import Scope, decorate, provide
from dishka.exceptions import NoFactoryError
from launchwright.kernel import (
    BaseDriver,
    BootError,
    DriverFactory,
    EventBus,
    KernelProvider,
    LaunchwrightError,
    Manager,
    ManagerConfig,
    MissingKeyError,
    Provider,
    Settings,
    Stamp,
    SystemClock,
    Target,
    bindings,
    make_container,
)
from launchwright.kernel import (
    Clock as KernelClock,
)
from pydantic import BaseModel


class Clock:
    def __init__(self, label: str) -> None:
        self.label = label


class Request:
    pass


class ClockProvider(dishka.Provider):
    scope = Scope.APP

    @provide
    def clock(self) -> Clock:
        return Clock("first")


class OverrideClockProvider(Provider):
    name = "override"
    scope = Scope.APP

    @provide
    def clock(self) -> Clock:
        return Clock("second")


class RequestProvider(dishka.Provider):
    @provide(scope=Scope.REQUEST)
    def request(self) -> Request:
        return Request()

    @provide(scope=Scope.REQUEST, cache=False)
    def label(self) -> str:
        return "transient"


async def test_settings_are_provided_at_app_scope() -> None:
    container = make_container([], {"mail": {"api_key": "k"}}, env_file=".env.test")
    settings = await container.get(Settings)
    assert settings["mail"] == {"api_key": "k"}
    assert settings.env_file == ".env.test"
    assert await container.get(Settings) is settings
    await container.close()


async def test_kernel_provides_event_bus_and_logger() -> None:
    container = make_container([], {})
    bus = await container.get(EventBus)
    assert bus is await container.get(EventBus)
    log = await container.get(logging.Logger)
    assert log.level == logging.INFO
    await container.close()


async def test_kernel_section_sets_the_log_level() -> None:
    container = make_container([], {"kernel": {"log_level": "debug"}})
    log = await container.get(logging.Logger)
    assert log.level == logging.DEBUG
    await container.close()


async def test_the_later_provider_wins() -> None:
    container = make_container([ClockProvider(), OverrideClockProvider()], {})
    assert (await container.get(Clock)).label == "second"
    await container.close()


def test_bindings_show_which_provider_bound_each_type() -> None:
    rows = bindings([ClockProvider(), OverrideClockProvider(), RequestProvider()])
    by_token = {row.token: row for row in rows}
    clock = by_token[f"{Clock.__module__}.Clock"]
    assert clock.bound_by == "override"
    assert clock.lifetime == "singleton"
    assert by_token[f"{Request.__module__}.Request"].lifetime == "scoped"
    assert by_token["builtins.str"].lifetime == "transient"
    assert by_token[f"{Request.__module__}.Request"].bound_by == "RequestProvider"


async def test_request_scope_gives_one_instance_per_scope() -> None:
    container = make_container([RequestProvider()], {})
    async with container() as first:
        a = await first.get(Request)
        assert a is await first.get(Request)
    async with container() as second:
        assert await second.get(Request) is not a
    await container.close()


# A module provider with a settings section, requirements and a boot step.

booted: list[str] = []


class MailSettings(BaseModel):
    default: str = "fake"
    drivers: dict[str, dict[str, Any]] = {}


class Transport(BaseDriver):
    pass


class KeyedTransport(Transport):
    def __init__(self, cfg: dict[str, Any]) -> None:
        super().__init__("resend", "1", [])
        self.api_key = cfg["api_key"]


class FakeTransport(Transport):
    def __init__(self, cfg: dict[str, Any]) -> None:
        super().__init__("fake", "1", [])


class MailManager(Manager[Transport]):
    kind = "mail"
    drivers: ClassVar[dict[str, DriverFactory[Any]]] = {
        "fake": FakeTransport,
        "resend": KeyedTransport,
    }


class MailProvider(Provider):
    name = "mail"
    requires = ("queue",)
    section = "mail"
    settings_model = MailSettings
    scope = Scope.APP

    def boot(self, settings: Settings) -> None:
        booted.append("mail")
        mail = settings.section("mail", MailSettings)
        MailManager(ManagerConfig(default=mail.default, drivers=mail.drivers)).check_drivers()

    @provide
    def manager(self, mail: MailSettings) -> MailManager:
        return MailManager(ManagerConfig(default=mail.default, drivers=mail.drivers))


class QueueProvider(Provider):
    name = "queue"

    def boot(self, settings: Settings) -> None:
        booted.append("queue")


@pytest.fixture(autouse=True)
def clear_booted() -> None:
    booted.clear()


async def test_boot_runs_in_requires_order() -> None:
    container = make_container([MailProvider(), QueueProvider()], {})
    assert booted == ["queue", "mail"]
    await container.close()


def test_missing_required_provider_fails_at_boot() -> None:
    with pytest.raises(BootError) as info:
        make_container([MailProvider()], {})
    assert info.value.code == "kernel.provider.missing"
    assert info.value.module == "mail"
    assert "queue" in str(info.value)


def test_requires_cycle_fails_at_boot() -> None:
    class A(Provider):
        name = "a"
        requires = ("b",)

    class B(Provider):
        name = "b"
        requires = ("a",)

    with pytest.raises(BootError) as info:
        make_container([A(), B()], {})
    assert info.value.code == "kernel.provider.cycle"


def test_kernel_is_an_implicit_requirement() -> None:
    class Uses(Provider):
        name = "uses"
        requires = ("kernel",)

    make_container([Uses()], {})


async def test_section_model_is_provided_to_factories() -> None:
    container = make_container(
        [QueueProvider(), MailProvider()],
        {"mail": {"default": "resend", "drivers": {"resend": {"api_key": "k"}}}},
    )
    manager = await container.get(MailManager)
    assert manager.driver().name == "resend"
    assert (await container.get(MailSettings)).default == "resend"
    await container.close()


def test_invalid_section_fails_at_boot_with_module_key_and_env_file() -> None:
    with pytest.raises(BootError) as info:
        make_container(
            [QueueProvider(), MailProvider()],
            {"mail": {"drivers": "nope"}},
            env_file=".env.staging",
        )
    err = info.value
    assert (err.module, err.key, err.env_file) == ("mail", "mail.drivers", ".env.staging")
    assert booted == ["queue"]


def test_missing_driver_key_fails_at_boot_with_module_key_and_env_file() -> None:
    with pytest.raises(BootError) as info:
        make_container(
            [QueueProvider(), MailProvider()],
            {"mail": {"default": "resend", "drivers": {"resend": {}}}},
            env_file=".env.production",
        )
    err = info.value
    assert isinstance(err, MissingKeyError)
    assert err.module == "mail"
    assert err.key == "mail.drivers.resend.api_key"
    assert err.env_file == ".env.production"
    for part in ("mail", "mail.drivers.resend.api_key", ".env.production"):
        assert part in str(err)


STAMP = {
    "version": "1.4.0",
    "release": "1842-a1b2c3d",
    "commit": "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
    "builtAt": "2026-11-20T10:31:07Z",
}


def json_lines(text: str) -> list[dict[str, Any]]:
    return [json.loads(line) for line in text.splitlines() if line.startswith("{")]


async def test_provides_the_stamp_of_the_settings_and_logs_app_start(
    capsys: pytest.CaptureFixture[str],
) -> None:
    container = make_container([], {"stamp": STAMP})
    stamp = await container.get(Stamp)
    assert stamp.section() == STAMP
    assert (await container.get(Settings)).section("stamp", Stamp) == stamp
    [start] = [e for e in json_lines(capsys.readouterr().err) if e["msg"] == "app.start"]
    assert (start["version"], start["release"]) == ("1.4.0", "1842-a1b2c3d")
    await container.close()


async def test_writes_no_start_line_for_a_cli_container(
    capsys: pytest.CaptureFixture[str],
) -> None:
    container = make_container([], {"stamp": STAMP}, announce=False)
    assert [e for e in json_lines(capsys.readouterr().err) if e["msg"] == "app.start"] == []
    await container.close()


async def test_fills_the_stamp_from_the_build_variables(tmp_path: Path) -> None:
    environ = {"LW_VERSION": "2.0.0", "LW_RELEASE": "9-abcdef0"}
    container = make_container([], {}, environ=environ, root=tmp_path)
    stamp = await container.get(Stamp)
    assert (stamp.version, stamp.release, stamp.commit) == ("2.0.0", "9-abcdef0", None)
    assert (await container.get(Settings))["stamp"]["release"] == "9-abcdef0"
    await container.close()


async def test_fills_the_stamp_from_version_with_release_dev(tmp_path: Path) -> None:
    (tmp_path / "VERSION").write_text("0.5.0\n")
    container = make_container([], {}, environ={}, root=tmp_path)
    stamp = await container.get(Stamp)
    assert (stamp.version, stamp.release) == ("0.5.0", "dev")
    await container.close()


def test_a_bad_stamp_section_fails_at_boot() -> None:
    with pytest.raises(BootError) as info:
        make_container([], {"stamp": {**STAMP, "release": "latest"}})
    err = info.value
    assert (err.code, err.key) == ("kernel.settings.invalid", "stamp.release")


async def test_the_kernel_logger_binds_the_release(capsys: pytest.CaptureFixture[str]) -> None:
    container = make_container([], {"stamp": STAMP})
    log = await container.get(logging.Logger)
    log.info("job.done", extra={"job": 1})
    [line] = [e for e in json_lines(capsys.readouterr().err) if e["msg"] == "job.done"]
    assert (line["job"], line["release"]) == (1, "1842-a1b2c3d")
    await container.close()


class Mailer:
    pass


class Ledger:
    pass


class Model:
    pass


class AppMailProvider(Provider):
    name = "mail"
    requires = ("ledger",)
    scope = Scope.APP

    @provide
    def mailer(self) -> Mailer:
        return Mailer()


class AppLedgerProvider(Provider):
    name = "ledger"
    scope = Scope.APP

    @provide
    def ledger(self) -> Ledger:
        return Ledger()


class AppModelProvider(Provider):
    name = "llm"
    scope = Scope.APP

    @provide
    def model(self) -> Model:
        return Model()


APPS = {
    "apps": {
        "reports": {
            "runtime": "python",
            "path": "apps/reports",
            "modules": ["mail", "ledger", "llm"],
            "processes": {"broker": {"command": "acme-broker", "modules": ["mail"]}},
        },
        "console": {"runtime": "web", "path": "apps/console"},
    }
}

APP_PROVIDERS = (AppMailProvider, AppLedgerProvider, AppModelProvider)

type AppBuild = Callable[..., dishka.AsyncContainer]


@pytest.fixture
async def app_build(tmp_path: Path) -> AsyncIterator[AppBuild]:
    """Builds the container of an app of ``APPS``. Closes each container after the test."""
    (tmp_path / "contracts").mkdir()
    (tmp_path / "contracts" / "apps.json").write_text(json.dumps(APPS), encoding="utf-8")
    built: list[dishka.AsyncContainer] = []

    def make(app: str, providers: list[dishka.Provider] | None = None) -> dishka.AsyncContainer:
        given = providers if providers is not None else [p() for p in APP_PROVIDERS]
        container = make_container(given, {}, app=app, root=tmp_path, environ={}, announce=False)
        built.append(container)
        return container

    yield make
    for container in built:
        await container.close()


async def test_wires_only_the_modules_of_the_app_process(app_build: AppBuild) -> None:
    container = app_build("reports.broker")
    assert isinstance(await container.get(Mailer), Mailer)
    assert isinstance(await container.get(Ledger), Ledger)
    with pytest.raises(NoFactoryError):
        await container.get(Model)


async def test_provides_the_target_of_the_app_process_with_the_host(app_build: AppBuild) -> None:
    host = socket.gethostname()
    target = await app_build("automation.broker").get(Target)
    bare = await app_build("automation").get(Target)
    assert (target, target.instance, bare.name, bare.instance) == (
        Target("automation", "broker", host),
        f"automation.broker@{host}",
        "automation",
        f"automation@{host}",
    )


async def test_provides_a_target_with_no_app_for_a_container_without_one() -> None:
    container = make_container([], {}, environ={}, announce=False)
    target = await container.get(Target)
    await container.close()
    assert (target.app, target.process, target.name, target.instance) == (None, None, None, None)


async def test_wires_every_module_of_the_app(app_build: AppBuild) -> None:
    assert isinstance(await app_build("reports").get(Model), Model)


def test_refuses_an_app_that_the_project_does_not_have(app_build: AppBuild) -> None:
    with pytest.raises(LaunchwrightError) as info:
        app_build("billing")
    assert info.value.code == "kernel.apps.unknown"


def test_refuses_an_app_that_does_not_run_python(app_build: AppBuild) -> None:
    with pytest.raises(LaunchwrightError) as info:
        app_build("console")
    assert info.value.code == "kernel.apps.runtime"


def test_refuses_a_listed_module_without_a_provider(app_build: AppBuild) -> None:
    with pytest.raises(BootError) as info:
        app_build("reports", [AppMailProvider(), AppLedgerProvider()])
    error = info.value
    assert (error.code, error.context) == (
        "kernel.module.not_in_app",
        {"app": "reports", "module": "llm"},
    )


class CountingClock:
    """A consumer wrapper of the kernel clock: no subclass, the same methods."""

    def __init__(self, inner: KernelClock) -> None:
        self.inner = inner
        self.calls = 0

    def now(self) -> datetime:
        self.calls += 1
        return self.inner.now()

    def timestamp(self) -> float:
        return self.inner.timestamp()

    async def sleep(self, seconds: float) -> None:
        await self.inner.sleep(seconds)


class CountClockProvider(Provider):
    name = "app"
    scope = Scope.APP

    @decorate
    def count(self, inner: KernelClock) -> KernelClock:
        return CountingClock(inner)


async def test_a_dishka_decorate_wraps_the_kernel_clock() -> None:
    container = make_container([CountClockProvider()], {}, announce=False)
    clock = await container.get(KernelClock)
    assert isinstance(clock, CountingClock)
    assert isinstance(clock.inner, SystemClock)
    clock.now()
    assert clock.calls == 1
    await container.close()


def test_bindings_name_the_provider_of_each_decorate() -> None:
    rows = {row.token: row for row in bindings([KernelProvider(), CountClockProvider()])}
    clock = rows[f"{KernelClock.__module__}.Clock"]
    assert (clock.bound_by, clock.decorated_by) == ("KernelProvider", ("app",))
