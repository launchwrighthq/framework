from typing import Any, ClassVar

import pytest
from launchwright.kernel import (
    BaseDriver,
    BootError,
    Driver,
    DriverFactory,
    LaunchwrightError,
    Manager,
    ManagerConfig,
    MissingKeyError,
)
from pydantic import BaseModel, ConfigDict


class Transport(BaseDriver):
    def send(self, to: str) -> str:
        return f"{self.name}:{to}"


class FakeTransport(Transport):
    def __init__(self, cfg: dict[str, Any]) -> None:
        super().__init__("fake", "1", ["templates"])
        self.cfg = cfg


class KeyedTransport(Transport):
    def __init__(self, cfg: dict[str, Any]) -> None:
        super().__init__("keyed", "1", [])
        self.api_key = cfg["api_key"]


class TypedConfig(BaseModel):
    region: str


class TypedTransport(Transport):
    def __init__(self, cfg: dict[str, Any]) -> None:
        super().__init__("typed", "1", ["templates"])
        self.cfg = TypedConfig.model_validate(cfg)


class BucketConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    bucket: str
    region: str


class BucketTransport(Transport):
    def __init__(self, cfg: dict[str, Any]) -> None:
        super().__init__("s3", "1", [])
        self.cfg = BucketConfig.model_validate(cfg)


class MailManager(Manager[Transport]):
    kind = "mail"
    drivers: ClassVar[dict[str, DriverFactory[Any]]] = {
        "fake": FakeTransport,
        "keyed": KeyedTransport,
        "typed": TypedTransport,
        "s3": BucketTransport,
    }


class TemplatedMailManager(MailManager):
    required_capabilities = ("templates",)


def config(default: str = "fake", **drivers: dict[str, Any]) -> ManagerConfig:
    return ManagerConfig(default=default, drivers=drivers)


def test_base_driver_satisfies_the_protocol() -> None:
    driver = FakeTransport({})
    assert isinstance(driver, Driver)
    assert driver.capabilities == frozenset({"templates"})
    assert driver.supports("templates")
    assert not driver.supports("attachments")


def test_default_driver_comes_from_config() -> None:
    manager = MailManager(config("fake", fake={"from": "a@b.c"}))
    driver = manager.driver()
    assert driver.name == "fake"
    assert isinstance(driver, FakeTransport)
    assert driver.cfg == {"from": "a@b.c"}


def test_accepts_a_plain_mapping() -> None:
    manager = MailManager({"default": "fake", "drivers": {}})
    assert manager.driver().name == "fake"


def test_named_driver_is_cached() -> None:
    manager = MailManager(config("fake", keyed={"api_key": "k"}))
    assert manager.driver("keyed") is manager.driver("keyed")
    assert manager.driver() is manager.driver("fake")


def test_unknown_driver_raises() -> None:
    manager = MailManager(config("fake"))
    with pytest.raises(LaunchwrightError) as info:
        manager.driver("postmark")
    assert info.value.code == "kernel.driver.unknown"
    assert info.value.context["kind"] == "mail"
    assert info.value.context["driver"] == "postmark"


def test_extend_adds_a_driver_on_this_instance_only() -> None:
    class Postmark(Transport):
        def __init__(self, cfg: dict[str, Any]) -> None:
            super().__init__("postmark", "1", [])

    manager = MailManager(config("postmark"))
    assert manager.extend("postmark", Postmark) is manager
    assert manager.driver().send("x") == "postmark:x"
    with pytest.raises(LaunchwrightError):
        MailManager(config("postmark")).driver()


def test_check_drivers_builds_every_configured_driver() -> None:
    manager = MailManager(config("fake", keyed={"api_key": "k"}))
    manager.check_drivers()
    assert manager.driver("keyed").api_key == "k"  # type: ignore[attr-defined]


def test_check_drivers_fails_on_a_missing_capability() -> None:
    manager = TemplatedMailManager(config("fake", keyed={"api_key": "k"}))
    with pytest.raises(BootError) as info:
        manager.check_drivers()
    assert info.value.code == "kernel.driver.capability"
    assert info.value.module == "mail"
    assert info.value.key == "mail.drivers.keyed"
    assert "templates" in str(info.value)


def test_check_drivers_raises_a_missing_key_error_for_a_factory_key_error() -> None:
    manager = MailManager(config("keyed", keyed={}))
    with pytest.raises(MissingKeyError) as info:
        manager.check_drivers()
    assert info.value.code == "kernel.driver.key.missing"
    assert info.value.module == "mail"
    assert info.value.key == "mail.drivers.keyed.api_key"
    assert isinstance(info.value.__cause__, KeyError)


def test_check_drivers_names_the_invalid_key_from_pydantic() -> None:
    manager = MailManager(config("typed", typed={}))
    with pytest.raises(BootError) as info:
        manager.check_drivers()
    assert info.value.key == "mail.drivers.typed.region"


def test_check_drivers_fails_on_an_unknown_default() -> None:
    manager = MailManager(config("postmark"))
    with pytest.raises(BootError) as info:
        manager.check_drivers()
    assert info.value.code == "kernel.driver.unknown"
    assert info.value.key == "mail.default"


def s3_manager() -> MailManager:
    return MailManager(config("fake", s3={"bucket": "b1", "region": "eu"}))


def test_build_merges_overrides_and_keeps_the_cached_driver() -> None:
    manager = s3_manager()
    built = manager.build("s3", bucket="b2")
    assert isinstance(built, BucketTransport)
    assert built.cfg == BucketConfig(bucket="b2", region="eu")
    cached = manager.driver("s3")
    assert isinstance(cached, BucketTransport)
    assert cached.cfg == BucketConfig(bucket="b1", region="eu")
    assert cached is not built


def test_build_returns_a_new_driver_on_each_call() -> None:
    manager = s3_manager()
    assert manager.build("s3", bucket="b2") is not manager.build("s3", bucket="b2")
    assert manager.build("s3") is not manager.driver("s3")


def test_build_accepts_an_override_named_name() -> None:
    manager = MailManager(config("fake"))
    built = manager.build("fake", name="x")
    assert isinstance(built, FakeTransport)
    assert built.cfg == {"name": "x"}


def test_build_fails_on_an_unknown_driver() -> None:
    with pytest.raises(LaunchwrightError) as info:
        s3_manager().build("postmark", token="x")
    assert info.value.code == "kernel.driver.unknown"
    assert info.value.context["driver"] == "postmark"


def test_build_fails_when_an_override_breaks_the_schema() -> None:
    with pytest.raises(BootError) as info:
        s3_manager().build("s3", bucket=5)
    assert info.value.code == "kernel.driver.config"
    assert info.value.key == "mail.drivers.s3.bucket"


def test_build_fails_with_config_key_unknown_on_a_key_the_driver_lacks() -> None:
    with pytest.raises(BootError) as info:
        s3_manager().build("s3", buckt="b2")
    assert info.value.code == "config.key.unknown"
    assert info.value.key == "mail.drivers.s3.buckt"


def test_manager_without_kind_or_drivers_is_rejected() -> None:
    class Broken(Manager[Transport]):
        pass

    with pytest.raises(LaunchwrightError) as info:
        Broken(config())
    assert info.value.code == "kernel.manager.invalid"


def two_stores() -> MailManager:
    return MailManager(
        config(
            "s3",
            s3={"bucket": "b1", "region": "eu"},
            media={"driver": "s3", "bucket": "media", "region": "us"},
        )
    )


def test_a_driver_entry_uses_the_factory_that_its_driver_key_names() -> None:
    manager = two_stores()
    media, main = manager.driver("media"), manager.driver("s3")
    assert isinstance(media, BucketTransport)
    assert isinstance(main, BucketTransport)
    assert (media.cfg, main.cfg) == (
        BucketConfig(bucket="media", region="us"),
        BucketConfig(bucket="b1", region="eu"),
    )
    assert manager.factory_name("media") == "s3"


def test_check_drivers_builds_a_second_driver_of_one_factory() -> None:
    manager = two_stores()
    manager.check_drivers()
    assert manager.driver("media") is not manager.driver("s3")


def test_check_drivers_names_an_entry_whose_driver_key_is_unknown() -> None:
    manager = MailManager(config("fake", media={"driver": "gcs"}))
    with pytest.raises(BootError) as info:
        manager.check_drivers()
    assert (info.value.code, info.value.key) == ("kernel.driver.unknown", "mail.drivers.media")
