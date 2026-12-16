import pytest
from launchwright.lab import DEFAULT_DEVICES, DeviceSettings, LabSettings
from pydantic import ValidationError


def test_config_device_joins_the_defaults_and_replaces_one_by_name() -> None:
    fold = {"width": 673, "height": 841, "scale": 2.6}
    phone = {"width": 393, "height": 852, "scale": 3}
    settings = LabSettings.model_validate({"devices": {"fold": fold, "phone": phone}})
    expected = {
        **DEFAULT_DEVICES,
        "fold": DeviceSettings.model_validate(fold),
        "phone": DeviceSettings.model_validate(phone),
    }
    assert settings.all_devices() == expected


def test_kit_keys_parse_and_an_unknown_kit_key_fails() -> None:
    settings = LabSettings.model_validate(
        {"apps": ["apps/admin/vite.config.ts"], "kit": {"css": ["apps/admin/src/app.css"]}}
    )
    assert settings.apps == ["apps/admin/vite.config.ts"]
    assert settings.kit.css == ["apps/admin/src/app.css"]
    assert LabSettings().apps == ["apps/console/vite.config.ts"]
    with pytest.raises(ValidationError):
        LabSettings.model_validate({"kit": {"files": []}})
