from collections.abc import Mapping

import pytest
from launchwright.kernel import BootError, KernelSettings, Settings
from pydantic import BaseModel


class MailSettings(BaseModel):
    api_key: str
    retries: int = 3


def test_settings_is_a_read_only_mapping() -> None:
    settings = Settings({"mail": {"api_key": "k"}})
    assert isinstance(settings, Mapping)
    assert settings["mail"] == {"api_key": "k"}
    assert list(settings) == ["mail"]
    assert len(settings) == 1
    assert settings.env_file == ".env"


def test_section_validates_into_the_model() -> None:
    settings = Settings({"mail": {"api_key": "k"}})
    mail = settings.section("mail", MailSettings)
    assert mail == MailSettings(api_key="k", retries=3)


def test_missing_section_validates_an_empty_mapping() -> None:
    class Defaults(BaseModel):
        level: str = "info"

    assert Settings({}).section("log", Defaults).level == "info"


def test_invalid_section_names_module_key_and_env_file() -> None:
    settings = Settings({"mail": {"retries": "many"}}, env_file=".env.production")
    with pytest.raises(BootError) as info:
        settings.section("mail", MailSettings)
    err = info.value
    assert err.code == "kernel.settings.invalid"
    assert err.module == "mail"
    assert err.key in {"mail.api_key", "mail.retries"}
    assert err.env_file == ".env.production"
    assert {e["key"] for e in err.context["errors"]} == {"mail.api_key", "mail.retries"}


def test_invalid_section_never_shows_the_value() -> None:
    settings = Settings({"mail": {"api_key": 12345678, "retries": "s3cr3t-value"}})
    with pytest.raises(BootError) as info:
        settings.section("mail", MailSettings)
    assert "s3cr3t-value" not in str(info.value)
    assert "s3cr3t-value" not in repr(info.value.context)
    assert "12345678" not in repr(info.value.context)


def test_section_that_is_not_a_mapping_fails() -> None:
    with pytest.raises(BootError) as info:
        Settings({"mail": "oops"}).section("mail", MailSettings)
    assert info.value.key == "mail"


def test_reads_the_sync_call_limit_of_the_kernel_section() -> None:
    settings = Settings({"kernel": {"sync": {"timeoutSeconds": 2.5}}})
    assert settings.section("kernel", KernelSettings).sync.timeout_seconds == 2.5


def test_gives_no_sync_call_limit_by_default() -> None:
    assert Settings({}).section("kernel", KernelSettings).sync.timeout_seconds is None


@pytest.mark.parametrize("limit", [0, -1])
def test_refuses_a_sync_call_limit_that_is_not_positive(limit: int) -> None:
    settings = Settings({"kernel": {"sync": {"timeoutSeconds": limit}}})
    with pytest.raises(BootError) as info:
        settings.section("kernel", KernelSettings)
    assert info.value.key == "kernel.sync.timeoutSeconds"
