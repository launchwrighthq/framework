from typing import Any

import pytest
from launchwright.kernel import BootError, make_container
from launchwright.observe import FakeLogDriver, LogManager, MetricsManager, ObserveProvider
from launchwright.observe.services.managers import UNCONFIGURED_EVENT


def unconfigured_lines(logs: LogManager) -> list[Any]:
    driver = logs.driver("fake")
    assert isinstance(driver, FakeLogDriver)
    return [line.fields["driver"] for line in driver.lines if line.msg == UNCONFIGURED_EVENT]


async def test_leaves_out_an_optional_victorialogs_driver_that_has_no_url() -> None:
    logs = {"default": "fake", "drivers": {"victorialogs": {"optional": True}}}
    container = make_container([ObserveProvider()], {"observe": {"logs": logs}})
    manager = await container.get(LogManager)
    assert manager.unconfigured == ("victorialogs",)
    assert unconfigured_lines(manager) == ["victorialogs"]
    await container.close()


async def test_serves_stdout_when_the_default_names_an_optional_driver_with_an_empty_url() -> None:
    logs = {"default": "victorialogs", "drivers": {"victorialogs": {"url": "", "optional": True}}}
    container = make_container([ObserveProvider()], {"observe": {"logs": logs}})
    manager = await container.get(LogManager)
    assert manager.driver().name == "stdout"
    assert manager.unconfigured == ("victorialogs",)
    await container.close()


async def test_builds_an_optional_victorialogs_driver_that_has_a_url() -> None:
    entry = {"url": "http://victorialogs.test:9428", "optional": True}
    logs = {"default": "victorialogs", "drivers": {"victorialogs": entry}}
    container = make_container([ObserveProvider()], {"observe": {"logs": logs}})
    manager = await container.get(LogManager)
    assert manager.driver().name == "victorialogs"
    assert manager.unconfigured == ()
    await container.close()


def test_writes_the_unconfigured_line_once_for_two_reports() -> None:
    manager = LogManager({"default": "fake", "drivers": {"victorialogs": {"optional": True}}})
    manager.report_unconfigured()
    manager.report_unconfigured()
    assert unconfigured_lines(manager) == ["victorialogs"]


async def test_serves_no_metrics_when_the_default_names_an_optional_driver_with_no_url() -> None:
    drivers = {"victoriametrics": {"optional": True}}
    settings = {
        "logs": {"default": "fake"},
        "metrics": {"default": "victoriametrics", "drivers": drivers},
    }
    container = make_container([ObserveProvider()], {"observe": settings})
    metrics = await container.get(MetricsManager)
    assert metrics.driver().name == "none"
    assert metrics.unconfigured == ("victoriametrics",)
    assert unconfigured_lines(await container.get(LogManager)) == ["victoriametrics"]
    await container.close()


def test_leaves_out_an_optional_entry_that_names_the_driver_by_its_driver_key() -> None:
    entry = {"driver": "victoriametrics", "url": "", "optional": True}
    manager = MetricsManager({"default": "fake", "drivers": {"store": entry}})
    assert manager.driver().name == "fake"
    assert manager.unconfigured == ("store",)


def test_refuses_a_victoria_driver_with_no_url_and_no_optional_key_at_boot() -> None:
    """Each case is one section and the key that the boot error names."""
    cases: list[tuple[dict[str, Any], str]] = [
        (
            {"logs": {"default": "victorialogs", "drivers": {"victorialogs": {}}}},
            "observe.logs.drivers.victorialogs.url",
        ),
        (
            {"metrics": {"default": "victoriametrics", "drivers": {"victoriametrics": {}}}},
            "observe.metrics.drivers.victoriametrics.url",
        ),
        (
            {"logs": {"default": "victorialogs", "drivers": {"victorialogs": {"optional": False}}}},
            "observe.logs.drivers.victorialogs.url",
        ),
    ]
    for settings, key in cases:
        with pytest.raises(BootError) as info:
            make_container([ObserveProvider()], {"observe": settings})
        assert info.value.key == key
