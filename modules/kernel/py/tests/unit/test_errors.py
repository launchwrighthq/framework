import pytest
from launchwright.kernel import BootError, LaunchwrightError


def test_error_keeps_code_message_and_context() -> None:
    err = LaunchwrightError("kernel.x", "it broke", context={"a": 1})
    assert err.code == "kernel.x"
    assert err.message == "it broke"
    assert err.context == {"a": 1}
    assert str(err) == "it broke"


def test_error_context_defaults_to_empty_dict() -> None:
    assert LaunchwrightError("kernel.x", "m").context == {}


def test_boot_error_names_module_key_and_env_file() -> None:
    err = BootError(
        "kernel.settings.invalid",
        "field required",
        module="mail",
        key="mail.drivers.resend.api_key",
        env_file=".env.local",
    )
    assert isinstance(err, LaunchwrightError)
    assert "mail" in str(err)
    assert "mail.drivers.resend.api_key" in str(err)
    assert ".env.local" in str(err)
    assert err.module == "mail"
    assert err.key == "mail.drivers.resend.api_key"
    assert err.env_file == ".env.local"


def test_boot_error_cause_is_kept() -> None:
    cause = KeyError("api_key")

    def wrap() -> None:
        try:
            raise cause
        except KeyError as e:
            raise BootError("kernel.x", "missing", module="mail") from e

    with pytest.raises(BootError) as info:
        wrap()
    assert info.value.__cause__ is cause
