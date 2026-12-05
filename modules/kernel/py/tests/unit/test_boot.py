from typing import Any, ClassVar

import pytest
from launchwright.kernel import (
    BaseDriver,
    BootContext,
    BootError,
    DriverFactory,
    KernelSettings,
    Manager,
    Provider,
    RuleFinding,
    Settings,
    environment_of,
    make_container,
)

order: list[str] = []


class Mailer:
    pass


class MailProvider(Provider):
    name = "mail"

    def register(self, app: BootContext) -> None:
        order.append("register mail")

        def needs_db(a: BootContext) -> RuleFinding | None:
            webhooks = a.settings.get("mail", {}).get("webhooks", False)
            if webhooks and not a.has(Mailer):
                return RuleFinding("mail.webhooks", "needs the db module")
            return None

        app.boot_rule("mail.webhook-needs-db", needs_db)

    def boot(self, settings: Settings) -> None:
        order.append("boot mail")


class AuditProvider(Provider):
    name = "audit"

    def register(self, app: BootContext) -> None:
        order.append("register audit")

    def boot(self, settings: Settings) -> None:
        order.append("boot audit")


def test_runs_every_register_then_the_rules_then_each_boot() -> None:
    order.clear()
    make_container([MailProvider(), AuditProvider()], {}, announce=False)
    assert order == ["register mail", "register audit", "boot mail", "boot audit"]


def test_a_rule_finding_fails_the_boot_with_the_module_key_and_env_file() -> None:
    order.clear()
    with pytest.raises(BootError) as info:
        make_container(
            [MailProvider()], {"mail": {"webhooks": True}}, env_file=".env.staging", announce=False
        )
    err = info.value
    assert (err.code, err.module, err.key, err.env_file, err.context) == (
        "kernel.boot.rule",
        "mail",
        "mail.webhooks",
        ".env.staging",
        {"rule": "mail.webhook-needs-db"},
    )
    assert order == ["register mail"]


class RaisingRuleProvider(Provider):
    name = "raising"

    def register(self, app: BootContext) -> None:
        def broken(_a: BootContext) -> str | None:
            raise KeyError("db")

        app.boot_rule("raising.rule", broken)


def test_a_rule_that_raises_fails_the_boot() -> None:
    with pytest.raises(BootError) as info:
        make_container([RaisingRuleProvider()], {}, announce=False)
    assert (info.value.code, info.value.module) == ("kernel.boot.rule", "raising")


class TwiceProvider(Provider):
    name = "twice"

    def register(self, app: BootContext) -> None:
        app.boot_rule("twice.rule", lambda _a: None)
        app.boot_rule("twice.rule", lambda _a: None)


def test_refuses_a_second_rule_of_one_name() -> None:
    with pytest.raises(BootError) as info:
        make_container([TwiceProvider()], {}, announce=False)
    assert (info.value.code, info.value.module) == ("kernel.boot.rule.duplicate", "twice")


class Transport(BaseDriver):
    def __init__(self, cfg: dict[str, Any]) -> None:
        super().__init__("fake", "1", [])


class MailManager(Manager[Transport]):
    kind = "mail"
    drivers: ClassVar[dict[str, DriverFactory[Any]]] = {"fake": Transport, "smtp": Transport}


class FakeMailProvider(Provider):
    name = "mail"

    def boot(self, settings: Settings) -> None:
        MailManager(settings.get("mail", {"default": "fake"})).check_drivers()


DEPLOYED = {"kernel": {"deployedEnvs": ["staging", "production"]}}


def test_refuses_a_local_driver_in_a_deployed_environment() -> None:
    with pytest.raises(BootError) as info:
        make_container([FakeMailProvider()], DEPLOYED, env_file=".env.production", announce=False)
    err = info.value
    assert (err.code, err.module, err.key, err.env_file) == (
        "kernel.driver.local",
        "mail",
        "mail.default",
        ".env.production",
    )


def test_refuses_a_second_entry_that_uses_a_local_driver() -> None:
    settings = {
        **DEPLOYED,
        "mail": {"default": "smtp", "drivers": {"smtp": {}, "backup": {"driver": "fake"}}},
    }
    with pytest.raises(BootError) as info:
        make_container([FakeMailProvider()], settings, env_file=".env.staging", announce=False)
    assert (info.value.code, info.value.key) == ("kernel.driver.local", "mail.drivers.backup")


@pytest.mark.parametrize(
    ("env_file", "kernel"),
    [
        (".env.local", DEPLOYED["kernel"]),
        (".env.production", {**DEPLOYED["kernel"], "allowLocalDrivers": ["mail.fake"]}),
        (".env.production", {}),
    ],
)
def test_accepts_a_local_driver_outside_the_deployed_rule(
    env_file: str, kernel: dict[str, Any]
) -> None:
    make_container([FakeMailProvider()], {"kernel": kernel}, env_file=env_file, announce=False)


class Scratch(BaseDriver):
    def __init__(self, cfg: dict[str, Any]) -> None:
        super().__init__("memory", "1", [])


class ReplicaCache(Scratch):
    allows_replica_local = True


class StoreManager(Manager[Scratch]):
    kind = "store"
    drivers: ClassVar[dict[str, DriverFactory[Any]]] = {"memory": Scratch, "cache": ReplicaCache}


class StoreProvider(Provider):
    name = "store"

    def boot(self, settings: Settings) -> None:
        StoreManager(settings.get("store", {"default": "memory"})).check_drivers()


def test_refuses_a_memory_driver_under_the_default_local_drivers() -> None:
    with pytest.raises(BootError) as info:
        make_container([StoreProvider()], DEPLOYED, env_file=".env.production", announce=False)
    assert (info.value.code, info.value.module, info.value.key) == (
        "kernel.driver.local",
        "store",
        "store.default",
    )


def test_accepts_a_local_driver_that_sets_allows_replica_local() -> None:
    settings = {
        "kernel": {**DEPLOYED["kernel"], "localDrivers": ["memory", "cache"]},
        "store": {"default": "cache", "drivers": {"cache": {}}},
    }
    make_container([StoreProvider()], settings, env_file=".env.production", announce=False)


def test_the_default_local_drivers_hold_memory() -> None:
    assert KernelSettings().local_drivers == ("fake", "log", "memory")


def test_check_drivers_outside_a_boot_refuses_nothing() -> None:
    MailManager({"default": "fake"}).check_drivers()


def test_reads_the_kernel_keys_of_the_ts_config() -> None:
    settings = KernelSettings.model_validate(
        {
            "lifecycle": {"lameDuckMs": 0, "drainMs": 9000},
            "deployedEnvs": ["production"],
            "localDrivers": ["fake"],
            "allowLocalDrivers": ["mail.log"],
            "role": "worker",
        }
    )
    assert (
        settings.lifecycle.lame_duck_ms,
        settings.lifecycle.drain_ms,
        settings.deployed_envs,
        settings.local_drivers,
        settings.allow_local_drivers,
    ) == (0, 9000, ("production",), ("fake",), ("mail.log",))


def test_names_the_environment_of_an_env_file() -> None:
    assert [environment_of(f) for f in (".env.production", ".env")] == ["production", None]
