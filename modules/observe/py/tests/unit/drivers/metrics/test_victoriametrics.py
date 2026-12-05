from typing import Any

from launchwright.kernel import Target
from launchwright.observe import HttpRequest, HttpResponse, VictoriaMetricsDriver

URL = "http://victoriametrics:8428"
TARGET = Target("acme", "worker", "host-1")


async def sent_lines(cfg: dict[str, Any], target: Target | None) -> list[str]:
    """The sample lines, without the timestamp, that a driver sends for one counter."""
    requests: list[HttpRequest] = []

    async def transport(request: HttpRequest) -> HttpResponse:
        requests.append(request)
        return HttpResponse(204, b"")

    settings = {"url": URL, "intervalMs": 0, **cfg}
    driver = VictoriaMetricsDriver(settings, transport=transport, target=target)
    driver.counter("jobs")
    await driver.flush()
    lines = [line for r in requests for line in r.body.decode().splitlines()]
    return [line.rsplit(" ", 1)[0] for line in lines if not line.startswith("#")]


async def test_labels_each_series_with_the_instance_of_its_target() -> None:
    assert await sent_lines({}, TARGET) == ['jobs{instance="acme.worker@host-1"} 1']


async def test_keeps_the_instance_label_of_the_config_over_the_target() -> None:
    lines = await sent_lines({"labels": {"instance": "api-1", "job": "api"}}, TARGET)
    assert lines == ['jobs{instance="api-1",job="api"} 1']


async def test_adds_no_instance_label_without_a_target_or_without_an_app() -> None:
    cases = {"no target": None, "no app": Target(host="host-1")}
    lines = {case: await sent_lines({}, target) for case, target in cases.items()}
    assert lines == {"no target": ["jobs 1"], "no app": ["jobs 1"]}
