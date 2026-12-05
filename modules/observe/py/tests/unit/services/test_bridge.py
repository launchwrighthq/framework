import io
import logging
from collections.abc import Iterator

import pytest
from launchwright.kernel import ManagerConfig, json_logger
from launchwright.observe import (
    FakeLogDriver,
    LogBridge,
    LogLine,
    LogManager,
    LogSettings,
    setup,
)

from ...support.logging_state import kept_logging


@pytest.fixture
def logs() -> LogManager:
    return LogManager(ManagerConfig(default="fake"))


def with_settings(**settings: object) -> LogManager:
    return LogManager(ManagerConfig(default="fake"), settings=LogSettings.model_validate(settings))


@pytest.fixture(autouse=True)
def restore_logging() -> Iterator[None]:
    with kept_logging("acme.noisy", "acme.chatty"):
        yield


def fake(logs: LogManager) -> FakeLogDriver:
    driver = logs.driver()
    assert isinstance(driver, FakeLogDriver)
    return driver


def lines(logs: LogManager) -> list[LogLine]:
    """The lines without the warnings of setup about the root handlers that pytest adds."""
    return [ln for ln in fake(logs).lines if ln.fields.get("logger") != "launchwright.observe"]


def test_writes_a_product_record_with_the_app_and_process(logs: LogManager) -> None:
    setup("reports.worker", logs)
    logging.getLogger("acme.reports").warning("report %s sent", "r1", extra={"report_id": "r1"})
    [line] = lines(logs)
    assert (line.level, line.msg) == ("warn", "report r1 sent")
    assert {k: line.fields[k] for k in ("app", "process", "logger", "report_id")} == {
        "app": "reports",
        "process": "worker",
        "logger": "acme.reports",
        "report_id": "r1",
    }


def test_names_the_process_after_the_app_for_a_bare_name(logs: LogManager) -> None:
    setup("admin", logs)
    logging.getLogger("acme.admin").error("refused")
    assert [(ln.level, ln.fields["process"]) for ln in lines(logs)] == [("error", "admin")]


def test_adds_the_traceback_of_a_logged_exception(logs: LogManager) -> None:
    setup("admin", logs)
    try:
        raise ValueError("bad input")
    except ValueError:
        logging.getLogger("acme.admin").exception("handler failed")
    [line] = lines(logs)
    assert line.fields["error"].endswith("ValueError: bad input")


def test_replaces_the_earlier_bridge_so_a_record_is_written_once(logs: LogManager) -> None:
    setup("admin", logs)
    bridge = setup("admin", logs, level="warn")
    logging.getLogger("acme.admin").info("dropped below the level")
    logging.getLogger("acme.admin").warning("kept")
    assert [ln.msg for ln in lines(logs)] == ["kept"]
    assert [h for h in logging.getLogger().handlers if isinstance(h, LogBridge)] == [bridge]


def test_sends_a_framework_line_to_the_driver_once(logs: LogManager) -> None:
    out = io.StringIO()
    json_logger(stream=out)
    setup("admin", logs)
    json_logger(stream=out)
    logging.getLogger("launchwright.db").info("pool ready")
    assert [(ln.msg, ln.fields["logger"]) for ln in lines(logs)] == [
        ("pool ready", "launchwright.db")
    ]
    assert out.getvalue() == ""


def test_removes_every_other_root_handler_when_exclusive(logs: LogManager) -> None:
    logging.getLogger().addHandler(logging.StreamHandler())
    bridge = setup("admin", logs, exclusive=True)
    assert logging.getLogger().handlers == [bridge]
    assert fake(logs).lines == []


def test_warns_once_about_each_other_root_handler(logs: LogManager) -> None:
    logging.getLogger().addHandler(logging.StreamHandler())
    others = list(logging.getLogger().handlers)
    bridge = setup("admin", logs)
    assert logging.getLogger().handlers == [*others, bridge]
    warnings = [ln for ln in fake(logs).lines if ln.fields.get("logger") == "launchwright.observe"]
    assert [(ln.level, ln.fields["handler"]) for ln in warnings] == [
        ("warn", type(h).__name__) for h in others
    ]
    assert "StreamHandler" in [ln.fields["handler"] for ln in warnings]


def test_applies_the_level_of_each_named_logger() -> None:
    logs = with_settings(levels={"acme.noisy": "error"})
    setup("admin", logs)
    logging.getLogger("acme.noisy").warning("dropped")
    logging.getLogger("acme.noisy").error("kept")
    logging.getLogger("acme.other").info("also kept")
    assert [ln.msg for ln in lines(logs)] == ["kept", "also kept"]


def test_takes_the_root_level_from_the_settings() -> None:
    logs = with_settings(level="warn")
    setup("admin", logs)
    logging.getLogger("acme.chatty").info("dropped")
    logging.getLogger("acme.chatty").warning("kept")
    assert [ln.msg for ln in lines(logs)] == ["kept"]


def test_applies_the_log_budget_per_message() -> None:
    logs = with_settings(budget={"perKey": 2, "windowMs": 60_000})
    bridge = setup("admin", logs)
    for _ in range(5):
        logging.getLogger("acme.chatty").info("retrying")
    bridge.flush()
    assert [ln.msg for ln in lines(logs)] == [
        "retrying",
        "retrying",
        "retrying suppressed 3 lines",
    ]


def test_redacts_a_secret_value_in_the_message_text(logs: LogManager) -> None:
    setup("admin", logs)
    logging.getLogger("acme.auth").warning("login failed for bo with password=%s", "hunter2")
    assert [ln.msg for ln in lines(logs)] == ["login failed for bo with password=[redacted]"]
