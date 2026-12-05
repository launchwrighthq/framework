import pytest
from launchwright.http import FORWARD_KEY_MIN, ForwardSettings, HttpSettings
from pydantic import ValidationError


def test_refuses_a_forward_key_shorter_than_the_minimum() -> None:
    with pytest.raises(ValidationError) as caught:
        ForwardSettings(key="k" * (FORWARD_KEY_MIN - 1))
    assert [error["loc"] for error in caught.value.errors()] == [("key",)]


def test_accepts_a_forward_section_with_no_key() -> None:
    settings = HttpSettings.model_validate({"forward": {"targets": {"api.serve": "http://x"}}})
    assert settings.forward is not None
    assert settings.forward.key is None


def test_accepts_a_forward_key_of_the_minimum_length() -> None:
    key = "k" * FORWARD_KEY_MIN
    assert ForwardSettings(key=key).key.get_secret_value() == key
