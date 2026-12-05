import asyncio
import json
import logging
import signal
import threading
from collections.abc import AsyncIterator, Callable, Iterator
from pathlib import Path
from typing import Any

import pytest
from dishka import Scope, provide
from launchwright.kernel import (
    BootContext,
    BootError,
    DrainContext,
    DrainHook,
    LaunchwrightError,
    Lifecycle,
    Provider,
    Sync,
    SyncContainer,
    SyncRunner,
    Target,
    make_sync_container,
)
from launchwright.kernel.lifecycle import EXIT_AGAIN
from launchwright.kernel.sync import default_runner

from ..support.signals import send, send_on


class Mailer:
    async def send(self, to: str) -> str:
        return f"sent {to}"


class Tally:
    count = 0


class Model:
    async def complete(self, prompt: str) -> str:
        return prompt


class Pool:
    closed = False


class PoolProvider(Provider):
    name = "mail"
    scope = Scope.APP

    @provide
    async def pool(self) -> AsyncIterator[Pool]:
        pool = Pool()
        yield pool
        pool.closed = True


class MailProvider(Provider):
    name = "mail"
    scope = Scope.APP

    @provide
    def mailer(self) -> Mailer:
        return Mailer()


class TallyProvider(Provider):
    name = "tally"
    scope = Scope.APP

    @provide
    def tally(self) -> Tally:
        return Tally()


class ModelProvider(Provider):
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
            "modules": ["mail", "tally"],
            "processes": {
                "worker": {"command": "acme-worker", "lanes": ["task"]},
                "mailer": {"command": "acme-mail", "modules": ["mail"]},
            },
        },
        "admin": {"runtime": "python", "path": "apps/admin", "modules": ["llm"]},
        "console": {"runtime": "web", "path": "apps/console"},
    }
}

type Build = Callable[..., SyncContainer]


def write_apps(root: Path) -> None:
    (root / "contracts").mkdir()
    (root / "contracts" / "apps.json").write_text(json.dumps(APPS), encoding="utf-8")


@pytest.fixture
def build(tmp_path: Path) -> Iterator[Build]:
    write_apps(tmp_path)
    built: list[SyncContainer] = []

    def make(app: str, settings: dict[str, Any] | None = None) -> SyncContainer:
        container = make_sync_container(
            app,
            [MailProvider(), TallyProvider(), ModelProvider()],
            settings,
            root=tmp_path,
            environ={},
            announce=False,
            runner=SyncRunner(),
        )
        built.append(container)
        return container

    yield make
    for container in built:
        container.close()


def test_provides_the_target_of_its_app_process(build: Build) -> None:
    target = build("automation.worker").get(Target)
    assert (target.app, target.process, target.name) == (
        "automation",
        "worker",
        "automation.worker",
    )


def test_returns_a_sync_view_of_an_async_instance(build: Build) -> None:
    mailer = build("reports").get(Mailer)
    assert isinstance(mailer, Sync)
    assert mailer.send("ops") == "sent ops"


def test_returns_a_plain_instance_as_it_is(build: Build) -> None:
    assert type(build("reports").get(Tally)) is Tally


def test_refuses_a_module_that_the_app_does_not_list(build: Build) -> None:
    with pytest.raises(LaunchwrightError) as info:
        build("reports").get(Model)
    assert info.value.code == "kernel.module.not_in_app"
    assert info.value.context == {"app": "reports", "module": "llm"}


def test_wires_the_modules_of_another_app(build: Build) -> None:
    assert build("admin").get(Model).complete("hi") == "hi"


def test_selects_the_process_of_the_app(build: Build) -> None:
    container = build("reports.worker")
    assert container.app.name == "reports"
    assert container.process is not None
    assert container.process.lanes == ("task",)


def test_sets_the_call_limit_from_the_kernel_section(build: Build) -> None:
    container = build("reports", {"kernel": {"sync": {"timeoutSeconds": 2.5}}})
    assert container.get(Mailer)._timeout == 2.5


def test_leaves_the_timeout_of_the_shared_runner_as_it_is(tmp_path: Path) -> None:
    write_apps(tmp_path)
    before = default_runner.timeout
    container = make_sync_container(
        "reports",
        [MailProvider(), TallyProvider()],
        {"kernel": {"sync": {"timeoutSeconds": 2.5}}},
        root=tmp_path,
        environ={},
        announce=False,
    )
    assert (default_runner.timeout, container.get(Mailer)._timeout) == (before, 2.5)


class Unbound:
    pass


def test_names_a_type_that_no_provider_of_the_app_gives(build: Build) -> None:
    with pytest.raises(LaunchwrightError) as info:
        build("reports").get(Unbound)
    assert (info.value.code, info.value.context) == (
        "kernel.module.not_in_app",
        {"app": "reports", "type": f"{Unbound.__module__}.Unbound"},
    )


def test_refuses_an_app_that_does_not_run_python(build: Build) -> None:
    with pytest.raises(LaunchwrightError) as info:
        build("console")
    assert info.value.code == "kernel.apps.runtime"


def test_closes_the_container_and_then_the_runner_loop(tmp_path: Path) -> None:
    write_apps(tmp_path)
    runner = SyncRunner("sync-container-close")
    container = make_sync_container(
        "reports",
        [PoolProvider(), TallyProvider()],
        root=tmp_path,
        environ={},
        announce=False,
        runner=runner,
    )
    pool = container.get(Pool)
    container.close()
    assert pool.closed is True
    assert [t for t in threading.enumerate() if t.name == "sync-container-close"] == []


def sync_container(root: Path, app: str, providers: list[Any], **options: Any) -> SyncContainer:
    return make_sync_container(
        app, providers, root=root, environ={}, announce=False, runner=SyncRunner(), **options
    )


def test_refuses_a_listed_module_without_a_provider_at_the_start(tmp_path: Path) -> None:
    write_apps(tmp_path)
    with pytest.raises(BootError) as info:
        sync_container(tmp_path, "reports", [MailProvider()])
    assert (info.value.code, info.value.context, info.value.key) == (
        "kernel.module.not_in_app",
        {"app": "reports", "module": "tally"},
        "apps.reports.modules",
    )


class Ledger:
    pass


class LedgerProvider(Provider):
    name = "ledger"
    scope = Scope.APP

    @provide
    def ledger(self) -> Ledger:
        return Ledger()


class NeedsLedgerProvider(Provider):
    name = "tally"
    requires = ("ledger",)
    scope = Scope.APP

    @provide
    def tally(self) -> Tally:
        return Tally()


def test_wires_a_module_that_a_listed_module_requires(tmp_path: Path) -> None:
    write_apps(tmp_path)
    container = sync_container(
        tmp_path, "reports", [MailProvider(), NeedsLedgerProvider(), LedgerProvider()]
    )
    assert type(container.get(Ledger)) is Ledger
    container.close()


def test_a_process_with_modules_wires_only_those(tmp_path: Path) -> None:
    write_apps(tmp_path)
    container = sync_container(tmp_path, "reports.mailer", [MailProvider(), TallyProvider()])
    assert container.get(Mailer).send("ops") == "sent ops"
    with pytest.raises(LaunchwrightError) as info:
        container.get(Tally)
    assert info.value.context == {"app": "reports", "module": "tally"}
    container.close()


class NeedsTallyMailProvider(Provider):
    name = "mail"
    requires = ("tally",)
    scope = Scope.APP

    @provide
    def mailer(self) -> Mailer:
        return Mailer()


def test_closes_the_modules_of_a_process_over_requires(tmp_path: Path) -> None:
    write_apps(tmp_path)
    container = sync_container(
        tmp_path, "reports.mailer", [NeedsTallyMailProvider(), TallyProvider()]
    )
    assert type(container.get(Tally)) is Tally
    container.close()


def test_gives_no_call_limit_without_the_kernel_key(build: Build) -> None:
    assert build("reports").get(Mailer)._timeout is None


resolved: list[str] = []


class Engine:
    pass


class EngineProvider(Provider):
    name = "mail"
    scope = Scope.APP
    eager = (Engine,)

    @provide
    def engine(self) -> Engine:
        resolved.append("engine")
        return Engine()


class BrokenProvider(Provider):
    name = "mail"
    scope = Scope.APP
    eager = (Engine,)

    @provide
    def engine(self) -> Engine:
        raise LaunchwrightError("db.url.invalid", "the database URL does not parse")


def test_resolves_the_eager_types_of_its_providers_at_the_start(tmp_path: Path) -> None:
    write_apps(tmp_path)
    resolved.clear()
    container = sync_container(tmp_path, "reports", [EngineProvider(), TallyProvider()])
    assert resolved == ["engine"]
    container.get(Engine)
    assert resolved == ["engine"]
    container.close()


def test_raises_the_error_of_an_eager_type_at_the_start(tmp_path: Path) -> None:
    write_apps(tmp_path)
    with pytest.raises(LaunchwrightError) as info:
        sync_container(tmp_path, "reports", [BrokenProvider(), TallyProvider()])
    assert info.value.code == "db.url.invalid"


def test_resolves_the_eager_list_of_the_caller_at_the_start(tmp_path: Path) -> None:
    write_apps(tmp_path)
    with pytest.raises(LaunchwrightError) as info:
        sync_container(
            tmp_path, "reports", [MailProvider(), TallyProvider()], eager=[Tally, Model]
        )
    assert (info.value.code, info.value.context) == (
        "kernel.module.not_in_app",
        {"app": "reports", "type": f"{Model.__module__}.Model"},
    )


def test_aget_resolves_inside_a_running_loop(build: Build) -> None:
    container = build("reports")

    async def main() -> tuple[str, str]:
        mailer = await container.aget(Mailer)
        with pytest.raises(LaunchwrightError) as info:
            container.get(Mailer)
        return await mailer.send("ops"), info.value.code

    assert asyncio.run(main()) == ("sent ops", "kernel.sync.in_loop")


def test_aget_refuses_a_module_that_the_app_does_not_list(build: Build) -> None:
    container = build("reports")
    with pytest.raises(LaunchwrightError) as info:
        asyncio.run(container.aget(Model))
    assert info.value.code == "kernel.module.not_in_app"


class LoopBound:
    """Records the loop that resolved it."""

    def __init__(self, loop: asyncio.AbstractEventLoop) -> None:
        self.loop = loop

    async def on_its_loop(self) -> bool:
        return asyncio.get_running_loop() is self.loop


class LoopBoundProvider(Provider):
    name = "mail"
    scope = Scope.APP

    @provide
    async def bound(self) -> LoopBound:
        return LoopBound(asyncio.get_running_loop())


@pytest.fixture
def shared(tmp_path: Path) -> Iterator[Callable[[], SyncContainer]]:
    write_apps(tmp_path)
    built: list[SyncContainer] = []

    def make() -> SyncContainer:
        container = make_sync_container(
            "reports",
            [LoopBoundProvider(), TallyProvider()],
            root=tmp_path,
            environ={},
            announce=False,
        )
        built.append(container)
        return container

    yield make
    for container in built:
        container.close()


@pytest.mark.parametrize("end", ["close", "stop"])
def test_leaves_the_shared_runner_of_the_process_running(
    shared: Callable[[], SyncContainer], end: str
) -> None:
    first, second = shared(), shared()
    bound = second.get(LoopBound)
    getattr(first, end)()
    assert bound.on_its_loop() is True
    assert second.get(LoopBound).loop is bound.loop


class DrainingMailProvider(Provider):
    name = "mail"
    scope = Scope.APP

    def __init__(self, hook: DrainHook) -> None:
        super().__init__()
        self._hook = hook

    def register(self, app: BootContext) -> None:
        app.lifecycle.on_drain("mail", self._hook)


def stop_on_signal(root: Path, hook: DrainHook) -> tuple[SystemExit, Lifecycle]:
    write_apps(root)
    container = sync_container(
        root,
        "reports",
        [DrainingMailProvider(hook), TallyProvider()],
        settings={"kernel": {"lifecycle": {"lameDuckMs": 0, "drainMs": 600_000}}},
    )
    lifecycle = container.resolve(Lifecycle)
    with (
        send_on(container.resolve(logging.Logger), "kernel.signal.wait", signal.SIGTERM),
        pytest.raises(SystemExit) as info,
    ):
        container.run_until_signal()
    return info.value, lifecycle


def test_run_until_signal_drains_a_sync_process_and_exits_0(tmp_path: Path) -> None:
    finished: list[str] = []

    async def job(_ctx: DrainContext) -> None:
        finished.append("job")

    stopped, lifecycle = stop_on_signal(tmp_path, job)
    assert (stopped.code, finished, lifecycle.state) == (0, ["job"], "stopped")


def test_run_until_signal_cancels_the_sync_drain_on_a_second_signal(tmp_path: Path) -> None:
    cancelled: list[bool] = []

    async def stuck(_ctx: DrainContext) -> None:
        send(signal.SIGINT)
        try:
            await asyncio.Event().wait()
        except asyncio.CancelledError:
            cancelled.append(True)
            raise

    stopped, lifecycle = stop_on_signal(tmp_path, stuck)
    assert (stopped.code, cancelled, lifecycle.state) == (EXIT_AGAIN, [True], "stopped")
