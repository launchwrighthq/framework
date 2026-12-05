import json
import threading
from collections.abc import Callable
from pathlib import Path
from typing import Any, cast

import pytest
from launchwright.kernel import LaunchwrightError, Stamp
from launchwright.kernel.testing import contract_tests
from launchwright.observe import (
    DatadogLogDriver,
    FakeLogDriver,
    HttpRequest,
    HttpResponse,
    LogDriver,
    LogLine,
    LogRecord,
    StdoutLogDriver,
    SyncTransport,
    VictoriaLogsDriver,
)
from launchwright.observe.testing import log_contract

from ..support.config_cases import config_cases, refused_key

STAMP = Stamp.model_validate(
    {"version": "1.4.0", "release": "1842-a1b2c3d", "builtAt": "2026-11-20T10:31:07+00:00"}
)

test_fake_log_driver = contract_tests(
    log_contract(lambda d: cast(FakeLogDriver, d).lines, STAMP), lambda: FakeLogDriver(stamp=STAMP)
)

_outputs: dict[int, list[str]] = {}


def _make_stdout() -> StdoutLogDriver:
    out: list[str] = []
    driver = StdoutLogDriver({}, write=out.append, stamp=STAMP)
    _outputs[id(driver)] = out
    return driver


def _read_stdout(d: LogDriver) -> list[LogLine]:
    lines = []
    for text in _outputs[id(d)]:
        row: dict[str, Any] = json.loads(text)
        fields = {k: v for k, v in row.items() if k not in ("level", "time", "msg")}
        lines.append(LogLine(row["level"], row["time"], row["msg"], fields))
    return lines


test_stdout_log_driver = contract_tests(log_contract(_read_stdout, STAMP), _make_stdout)


# The HTTP drivers replay the same recorded fixtures as the TS tests.
FIXTURES = Path(__file__).parents[3] / "fixtures" / "replay"


def load(name: str) -> dict[str, Any]:
    data: dict[str, Any] = json.loads((FIXTURES / f"{name}.json").read_text())
    return data


def replay(fixture: dict[str, Any], outcome: str = "ok") -> tuple[SyncTransport, list[HttpRequest]]:
    """A blocking transport that checks each request against the fixture and replays it."""
    requests: list[HttpRequest] = []
    expected = fixture["request"]

    def send(request: HttpRequest) -> HttpResponse:
        assert request.method == expected["method"]
        assert request.url == expected["url"]
        headers = {k.lower(): v for k, v in request.headers.items()}
        for key, value in expected["headers"].items():
            assert headers[key.lower()] == value, key
        requests.append(request)
        response = fixture["responses"][outcome]
        return HttpResponse(response["status"], response["body"].encode())

    return send, requests


VL = load("victorialogs")
DD = load("datadog")
_sent: dict[int, list[HttpRequest]] = {}


def _make_vl() -> VictoriaLogsDriver:
    transport, requests = replay(VL)
    driver = VictoriaLogsDriver(VL["config"], transport=transport, stamp=STAMP)
    _sent[id(driver)] = requests
    return driver


def _read_vl(d: LogDriver) -> list[LogLine]:
    lines = []
    for r in _sent[id(d)]:
        for text in r.body.decode().split("\n"):
            if not text:
                continue
            row: dict[str, Any] = json.loads(text)
            assert row["service"] == "api"
            fields = {
                k: v for k, v in row.items() if k not in ("_msg", "_time", "level", "service")
            }
            lines.append(LogLine(row["level"], row["_time"], row["_msg"], fields))
    return lines


def _make_dd() -> DatadogLogDriver:
    transport, requests = replay(DD)
    driver = DatadogLogDriver(DD["config"], transport=transport, stamp=STAMP)
    _sent[id(driver)] = requests
    return driver


_DD_KEYS = ("message", "status", "date", "service", "ddsource", "ddtags", "hostname")


def _read_dd(d: LogDriver) -> list[LogLine]:
    lines = []
    for r in _sent[id(d)]:
        for row in json.loads(r.body):
            assert row["service"] == "api"
            assert row["ddsource"] == "launchwright"
            assert row["ddtags"] == "env:test"
            fields = {k: v for k, v in row.items() if k not in _DD_KEYS}
            lines.append(LogLine(row["status"], row["date"], row["message"], fields))
    return lines


test_victorialogs_log_driver = contract_tests(log_contract(_read_vl, STAMP), _make_vl)
test_datadog_log_driver = contract_tests(log_contract(_read_dd, STAMP), _make_dd)


@pytest.mark.parametrize(
    ("fixture", "make"),
    [
        (VL, lambda t: VictoriaLogsDriver(VL["config"], transport=t)),
        (DD, lambda t: DatadogLogDriver(DD["config"], transport=t)),
    ],
)
def test_refused_batch_raises_with_status_and_no_credential(
    fixture: dict[str, Any], make: Callable[[SyncTransport], LogDriver]
) -> None:
    transport, _ = replay(fixture, "refused")
    driver = make(transport)
    driver.write(LogRecord("info", "x"))
    with pytest.raises(LaunchwrightError) as info:
        driver.flush()
    assert info.value.code == "observe.log.send"
    assert info.value.context["status"] == fixture["responses"]["refused"]["status"]
    assert "vl-secret" not in info.value.message
    assert "dd-api-key" not in info.value.message


def test_a_full_batch_is_sent_without_flush() -> None:
    transport, requests = replay(VL)
    sent = threading.Event()

    def signalled(request: HttpRequest) -> HttpResponse:
        response = transport(request)
        sent.set()
        return response

    driver = VictoriaLogsDriver({**VL["config"], "batchSize": 2}, transport=signalled)
    driver.write(LogRecord("info", "a"))
    assert requests == []
    driver.write(LogRecord("info", "b"))
    # The daemon thread of the driver sends; 5 s only bounds a hang.
    assert sent.wait(5)
    assert len(requests) == 1


def test_keeps_a_path_prefix_of_the_victorialogs_base_url() -> None:
    url = VL["request"]["url"].replace("9428/", "9428/logs/")
    transport, requests = replay({**VL, "request": {**VL["request"], "url": url}})
    config = {**VL["config"], "url": "http://victorialogs:9428/logs/"}
    driver = VictoriaLogsDriver(config, transport=transport)
    driver.write(LogRecord("info", "a"))
    driver.flush()
    assert len(requests) == 1


@pytest.mark.parametrize("case", config_cases("logs"))
def test_checks_the_config_of_an_http_log_driver(case: dict[str, Any]) -> None:
    refused = refused_key(case["input"]["driver"], case["input"]["config"])
    assert {"refusedKey": refused} == case["expect"]


def test_stdout_line_starts_with_level_time_msg_and_a_field_does_not_replace_them() -> None:
    out: list[str] = []
    StdoutLogDriver(write=out.append).write(LogRecord("info", "hi", fields={"msg": "x", "a": 1}))
    row = json.loads(out[0])
    assert list(row) == ["level", "time", "msg", "version", "release", "a"]
    assert row["msg"] == "hi"
