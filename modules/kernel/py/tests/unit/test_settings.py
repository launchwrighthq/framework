from collections.abc import Mapping
from typing import Any

import pytest
from launchwright.kernel import BootError, KernelSettings, SectionModel, Settings
from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel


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


class RetrySettings(SectionModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    attempts: int = 3
    backoff_ms: int = 500


class StrictMailSettings(SectionModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)
    ts_keys = frozenset({"templates"})

    sender: str = "app@example.com"
    retry: RetrySettings = RetrySettings()
    extra: dict[str, Any] = Field(default_factory=dict)


def unknown_key_failure(raw: dict[str, Any]) -> BootError:
    with pytest.raises(BootError) as info:
        Settings({"mail": raw}, env_file=".env.staging").section("mail", StrictMailSettings)
    return info.value


def test_fails_on_an_unknown_key_and_names_the_closest_known_key() -> None:
    err = unknown_key_failure({"sendr": "a@b.test"})
    assert (err.code, err.key, err.env_file) == ("config.key.unknown", "mail.sendr", ".env.staging")
    assert err.context == {"section": "mail", "closest": "mail.sender"}
    assert 'the closest known key is "mail.sender"' in str(err)


def test_names_the_closest_key_of_a_nested_object() -> None:
    err = unknown_key_failure({"retry": {"backofMs": 1}})
    assert (err.key, err.context["closest"]) == ("mail.retry.backofMs", "mail.retry.backoffMs")


def test_drops_a_key_that_only_the_ts_section_reads() -> None:
    mail = Settings({"mail": {"templates": "mail", "extra": {"tags": ["a"]}}}).section(
        "mail", StrictMailSettings
    )
    assert (mail.sender, mail.extra) == ("app@example.com", {"tags": ["a"]})


def test_fails_the_kernel_section_on_an_unknown_key() -> None:
    with pytest.raises(BootError) as info:
        Settings({"kernel": {"deployedEnv": ["production"], "role": "web"}}).section(
            "kernel", KernelSettings
        )
    assert (info.value.key, info.value.context["closest"]) == (
        "kernel.deployedEnv",
        "kernel.deployedEnvs",
    )
