import json
from typing import Any

from launchwright.kernel import Target
from launchwright.observe import HttpRequest, HttpResponse, LogRecord, VictoriaLogsDriver

URL = "http://victorialogs:9428"
TARGET = Target("acme", "worker", "host-1")


def sent_services(cfg: dict[str, Any], target: Target | None) -> list[str]:
    """The ``service`` of each line that a driver with ``cfg`` and ``target`` sends."""
    requests: list[HttpRequest] = []

    def transport(request: HttpRequest) -> HttpResponse:
        requests.append(request)
        return HttpResponse(200, b"")

    driver = VictoriaLogsDriver(cfg, transport=transport, target=target)
    driver.write(LogRecord("info", "job done"))
    driver.flush()
    rows = [json.loads(line) for r in requests for line in r.body.decode().splitlines()]
    return [row["service"] for row in rows]


def test_labels_each_line_with_the_app_of_its_target() -> None:
    assert sent_services({"url": URL}, TARGET) == [TARGET.app]


def test_keeps_the_service_of_the_config_over_the_target() -> None:
    assert sent_services({"url": URL, "service": "api"}, TARGET) == ["api"]


def test_keeps_the_service_app_without_a_target_or_without_an_app() -> None:
    cases = {"no target": None, "no app": Target(host="host-1")}
    services = {case: sent_services({"url": URL}, target) for case, target in cases.items()}
    assert services == {"no target": ["app"], "no app": ["app"]}
