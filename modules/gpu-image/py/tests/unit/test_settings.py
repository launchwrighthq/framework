"""The ``[gpu-image.broker]`` table, the host token as text or as the env key that holds it,
and the time limit of the restart command of ``[gpu-image.host]``."""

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


URL_KEY = "LW_BROKER_URL"


def broker_table(**table: object) -> HostBrokerSettings:
    section = {"repository": "registry.example.test/app", "broker": {"token": TOKEN, **table}}
    parsed = GpuImageSettings.model_validate(section).broker
    assert parsed is not None
    return parsed


def test_reads_the_broker_url_from_the_env_key_that_the_table_names() -> None:
    table = broker_table(url={"env": URL_KEY})
    assert table.broker_url({URL_KEY: f" {URL} ", "OTHER": "x"}) == URL
    assert broker_table(url=URL).broker_url({URL_KEY: "https://other.example.test"}) == URL
    assert table.use == "without-storage"
    assert broker_table(url=URL, use="always").use == "always"


@pytest.mark.parametrize("env", [{}, {URL_KEY: ""}, {URL_KEY: "broker.example.test"}])
def test_refuses_a_url_key_that_is_not_set_or_holds_no_http_url(env: dict[str, str]) -> None:
    with pytest.raises(LaunchwrightError) as caught:
        broker_table(url={"env": URL_KEY}).broker_url(env)
    assert (caught.value.code, caught.value.context) == (
        "gpu-image.broker.url",
        {"variable": URL_KEY},
    )
    assert "broker.example.test" not in caught.value.message


@pytest.mark.parametrize(
    "table",
    [{"url": "ftp://broker.example.test"}, {"url": {"env": ""}}, {"url": URL, "use": "never"}],
)
def test_refuses_a_broker_table_with_a_bad_url_or_use(table: dict[str, object]) -> None:
    with pytest.raises(ValidationError):
        broker_table(**table)


def test_defaults_the_restart_command_limit_to_five_minutes_and_reads_another() -> None:
    section = {"repository": "registry.example.test/app"}
    assert GpuImageSettings.model_validate(section).host.restart_seconds == 300
    given = {**section, "host": {"restartSeconds": 30}}
    assert GpuImageSettings.model_validate(given).host.restart_seconds == 30
