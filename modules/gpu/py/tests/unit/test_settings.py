"""The quarantine, ready deadline and strike table keys of section ``gpu``."""

from __future__ import annotations

import pytest
from launchwright.gpu import GpuSettings
from pydantic import ValidationError


def test_defaults_the_quarantine_to_one_day_one_week_and_thirty_days() -> None:
    settings = GpuSettings()
    day = 86_400
    assert settings.placement.quarantine.steps == (day, 7 * day, 30 * day)
    assert settings.placement.quarantine.window_seconds == 30 * day


def test_defaults_the_ready_deadline_above_the_boot_grace_plus_the_beat_deadline() -> None:
    watchdog = GpuSettings().watchdog
    assert watchdog.ready_deadline_seconds == 2400
    assert watchdog.ready_deadline_seconds > (
        watchdog.boot_grace_seconds + watchdog.deadline_seconds
    )


def test_names_the_strike_table_gpu_machine_strikes_by_default() -> None:
    assert GpuSettings().tables.strikes == "gpu_machine_strikes"


def test_reads_the_keys_in_camel_case() -> None:
    settings = GpuSettings.model_validate(
        {
            "placement": {"quarantine": {"windowSeconds": 3600, "steps": [60, 120]}},
            "watchdog": {"readyDeadlineSeconds": 0},
            "tables": {"strikes": "lwg_strikes"},
        }
    )
    assert settings.placement.quarantine.window_seconds == 3600
    assert settings.placement.quarantine.steps == (60, 120)
    assert settings.watchdog.ready_deadline_seconds == 0
    assert settings.tables.strikes == "lwg_strikes"


def test_reads_the_call_url_life_and_the_registry_timeout() -> None:
    settings = GpuSettings.model_validate(
        {"broker": {"callUrlSeconds": 600}, "images": {"registryTimeoutSeconds": 5}}
    )
    assert settings.broker.call_url_seconds == 600
    assert settings.images.registry_timeout_seconds == 5
    assert GpuSettings().broker.call_url_seconds == 3600
    assert GpuSettings().images.registry_timeout_seconds == 30.0


def test_takes_an_empty_list_of_steps() -> None:
    settings = GpuSettings.model_validate({"placement": {"quarantine": {"steps": []}}})
    assert settings.placement.quarantine.steps == ()


@pytest.mark.parametrize(
    "section",
    [
        {"placement": {"quarantine": {"steps": [60, 0]}}},
        {"placement": {"quarantine": {"windowSeconds": 0}}},
        {"watchdog": {"readyDeadlineSeconds": -1}},
        {"tables": {"strikes": "Bad Name"}},
        {"limit": {"mode": "off"}},
        {"limit": {"maxGpus": -1}},
        {"limit": {"warnPercent": 0}},
    ],
)
def test_refuses_a_value_out_of_range(section: dict[str, object]) -> None:
    with pytest.raises(ValidationError):
        GpuSettings.model_validate(section)


def test_sets_no_upload_limit_by_default() -> None:
    assert GpuSettings().broker.weights.upload_max_bytes is None


def test_reads_the_upload_limit_of_the_broker() -> None:
    settings = GpuSettings.model_validate({"broker": {"weights": {"uploadMaxBytes": 1073741824}}})
    assert settings.broker.weights.upload_max_bytes == 1073741824


def test_refuses_an_upload_limit_of_zero() -> None:
    with pytest.raises(ValidationError):
        GpuSettings.model_validate({"broker": {"weights": {"uploadMaxBytes": 0}}})


def test_defaults_the_host_join_to_none() -> None:
    join = GpuSettings().fleet.join
    assert (join.default, join.drivers) == ("none", {})


def test_reads_the_tailscale_keys_of_the_host_join() -> None:
    tailscale = {
        "apiUrl": "https://api.example.test",
        "credentialFile": "/run/example/tailnet-api-credential",
        "loginServer": "https://login.example.test",
        "tags": ["tag:example-host"],
        "keyTtlSeconds": 900,
    }
    settings = GpuSettings.model_validate(
        {"fleet": {"join": {"default": "tailscale", "drivers": {"tailscale": tailscale}}}}
    )
    assert settings.fleet.join.default == "tailscale"
    assert settings.fleet.join.drivers == {"tailscale": tailscale}
    with pytest.raises(ValidationError):
        GpuSettings.model_validate({"fleet": {"join": {"credentialFile": "/x"}}})


def test_sets_no_limit_of_the_environment_and_no_live_switch_by_default() -> None:
    settings = GpuSettings()
    assert set(settings.limit.model_dump().values()) == {None}
    assert settings.live is None
    tables = (settings.tables.fleet_state, settings.tables.limit_events)
    assert tables == ("gpu_fleet_state", "gpu_limit_events")


def test_reads_none_as_no_daily_cap() -> None:
    assert GpuSettings.model_validate({"budget": {"daily": "none"}}).budget.daily == {}
    with pytest.raises(ValidationError):
        GpuSettings.model_validate({"budget": {"daily": "any"}})


def test_reads_the_limit_of_the_environment_in_camel_case() -> None:
    limit = {"mode": "hold", "maxGpus": "none", "graceSeconds": 0, "queued": "fail"}
    settings = GpuSettings.model_validate({"limit": {**limit, "warnPercent": 90}, "live": True})
    assert settings.limit.model_dump(by_alias=True) == {**limit, "warnPercent": 90}
    assert settings.live is True
