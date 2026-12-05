"""The ``[gpu-image.broker]`` table: the host token as text, or as the env key that holds it."""

from __future__ import annotations

import pytest
from launchwright.gpu_image.settings import GpuImageSettings, HostBrokerSettings
from launchwright.kernel import LaunchwrightError
from pydantic import ValidationError

URL = "https://broker.example.test"
KEY = "LW_GPU_HOST_TOKEN"
TOKEN = "host-token-of-a-test"


def broker(token: object) -> HostBrokerSettings:
    section = {"repository": "registry.example.test/app", "broker": {"url": URL, "token": token}}
    parsed = GpuImageSettings.model_validate(section).broker
    assert parsed is not None
    return parsed


def test_reads_the_token_from_the_env_key_that_the_table_names() -> None:
    assert broker({"env": KEY}).host_token({KEY: TOKEN, "OTHER": "x"}) == TOKEN


def test_keeps_a_token_that_the_table_holds_as_text() -> None:
    assert broker(TOKEN).host_token({KEY: "another-token"}) == TOKEN


@pytest.mark.parametrize("env", [{}, {KEY: ""}, {KEY: "  "}])
def test_refuses_an_env_key_that_is_not_set_or_is_empty(env: dict[str, str]) -> None:
    with pytest.raises(LaunchwrightError) as caught:
        broker({"env": KEY}).host_token(env)
    assert (caught.value.code, caught.value.context) == (
        "gpu-image.broker.token",
        {"variable": KEY},
    )


@pytest.mark.parametrize("token", ["", {"env": ""}, {"env": "NOT A KEY"}, {"file": "token"}, {}])
def test_refuses_a_token_that_is_no_text_and_names_no_env_key(token: object) -> None:
    with pytest.raises(ValidationError):
        broker(token)


def test_leaves_the_token_out_of_the_repr_of_the_table() -> None:
    assert TOKEN not in repr(broker(TOKEN))
