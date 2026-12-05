from launchwright.lab import DEFAULT_DEVICES, DeviceSettings, LabSettings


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
