import json
import math
import re
from collections.abc import Callable
from pathlib import Path
from typing import Any, cast

import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.kernel.testing import contract_tests
from launchwright.observe import (
    PACKAGE_VERSION,
    DatadogMetricsDriver,
    EmfMetricsDriver,
    FakeLogDriver,
    FakeMetricsDriver,
    HttpRequest,
    HttpResponse,
    LogMetricsDriver,
    MetricsDriver,
    NoneMetricsDriver,
    OtlpMetricsDriver,
    Series,
    Transport,
    VictoriaMetricsDriver,
)
from launchwright.observe.testing import SentMetric, metrics_contract

from ..support.config_cases import config_cases, refused_key

# The HTTP drivers replay the same recorded fixtures as the TS tests.
FIXTURES = Path(__file__).parents[3] / "fixtures" / "replay"


def load(name: str) -> dict[str, Any]:
    data: dict[str, Any] = json.loads((FIXTURES / f"{name}.json").read_text())
    return data


def replay(fixture: dict[str, Any], outcome: str = "ok") -> tuple[Transport, list[HttpRequest]]:
    requests: list[HttpRequest] = []
    expected = fixture["request"]

    async def send(request: HttpRequest) -> HttpResponse:
        assert request.method == expected["method"]
        assert request.url == expected["url"]
        headers = {k.lower(): v for k, v in request.headers.items()}
        for key, value in expected["headers"].items():
            assert headers[key.lower()] == value, key
        requests.append(request)
        response = fixture["responses"][outcome]
        return HttpResponse(response["status"], response["body"].encode())

    return send, requests


def from_series(s: Series) -> SentMetric:
    if s.type == "histogram":
        return {
            "type": s.type,
            "name": s.name,
            "tags": s.tags,
            "count": s.count,
            "sum": s.sum,
            "min": s.min,
            "max": s.max,
        }
    return {"type": s.type, "name": s.name, "tags": s.tags, "value": s.value}


test_fake_metrics_driver = contract_tests(
    metrics_contract(lambda d: [from_series(s) for s in cast(FakeMetricsDriver, d).series]),
    FakeMetricsDriver,
)
test_none_metrics_driver = contract_tests(metrics_contract(lambda d: []), NoneMetricsDriver)

VM = load("victoriametrics")
DDM = load("datadog-metrics")
_sent: dict[int, list[HttpRequest]] = {}

_SAMPLE = re.compile(r"^([^{\s]+)(?:\{(.*)\})? (\S+) (\d{13})$")
_LABEL = re.compile(r'(\w+)="((?:[^"\\]|\\.)*)"')


def from_prometheus(bodies: list[str]) -> list[SentMetric]:
    """Read the Prometheus text bodies back. Running totals become the value of each interval."""
    out: list[SentMetric] = []
    totals: dict[str, float] = {}
    for body in bodies:
        assert body.endswith("\n")
        types: dict[str, str] = {}
        summaries: dict[str, SentMetric] = {}
        for line in filter(None, body.split("\n")):
            if line.startswith("# TYPE "):
                _, _, name, kind = line.split(" ")
                types[name] = kind
                continue
            m = _SAMPLE.match(line)
            assert m, line
            sample, raw_labels, raw_value = m.group(1), m.group(2) or "", m.group(3)
            tags = {k: re.sub(r"\\(.)", r"\1", v) for k, v in _LABEL.findall(raw_labels)}
            assert tags.pop("job") == "api"
            value = float(raw_value)
            suffix = re.match(r"^(.*)_(sum|count)$", sample)
            name = sample if sample in types else (suffix.group(1) if suffix else sample)
            kind = types[name]
            if kind == "gauge":
                out.append({"type": "gauge", "name": name, "tags": tags, "value": value})
            elif kind == "counter":
                key = json.dumps([name, tags])
                out.append(
                    {
                        "type": "counter",
                        "name": name,
                        "tags": tags,
                        "value": value - totals.get(key, 0),
                    }
                )
                totals[key] = value
            else:
                assert kind == "summary"
                quantile = tags.pop("quantile", None)
                key = json.dumps([name, tags])
                s = summaries.setdefault(key, {"type": "histogram", "name": name, "tags": tags})
                if quantile == "0":
                    s["min"] = value
                elif quantile == "1":
                    s["max"] = value
                else:
                    assert suffix
                    part = suffix.group(2)
                    tkey = json.dumps([name, tags, part])
                    s[part] = value - totals.get(tkey, 0)
                    totals[tkey] = value
        out += summaries.values()
    return out


def _make_vm() -> VictoriaMetricsDriver:
    transport, requests = replay(VM)
    driver = VictoriaMetricsDriver(VM["config"], transport=transport)
    _sent[id(driver)] = requests
    return driver


test_victoriametrics_driver = contract_tests(
    metrics_contract(lambda d: from_prometheus([r.body.decode() for r in _sent[id(d)]])), _make_vm
)


def from_datadog(bodies: list[bytes]) -> list[SentMetric]:
    """Read the Datadog series back. The four series of a histogram become one."""
    out: list[SentMetric] = []
    for body in bodies:
        parts: dict[str, SentMetric] = {}
        for s in json.loads(body)["series"]:
            assert s["resources"] == [{"name": "api-1", "type": "host"}]
            assert "env:test" in s["tags"]
            [point] = s["points"]
            assert isinstance(point["timestamp"], int)
            tags = dict(t.split(":", 1) for t in s["tags"] if t != "env:test")
            part = re.match(r"^(.*)\.(count|sum|min|max)$", s["metric"])
            if part:
                name, which = part.group(1), part.group(2)
                assert s["type"] == (1 if which in ("count", "sum") else 3)
                h = parts.setdefault(
                    json.dumps([name, tags]), {"type": "histogram", "name": name, "tags": tags}
                )
                h[which] = point["value"]
                continue
            assert s["type"] in (1, 3)
            kind = "counter" if s["type"] == 1 else "gauge"
            out.append({"type": kind, "name": s["metric"], "tags": tags, "value": point["value"]})
        out += parts.values()
    return out


def _make_dd() -> DatadogMetricsDriver:
    transport, requests = replay(DDM)
    driver = DatadogMetricsDriver(DDM["config"], transport=transport)
    _sent[id(driver)] = requests
    return driver


test_datadog_metrics_driver = contract_tests(
    metrics_contract(lambda d: from_datadog([r.body for r in _sent[id(d)]])), _make_dd
)


@pytest.mark.parametrize(
    ("fixture", "make", "secret"),
    [
        (VM, lambda t: VictoriaMetricsDriver(VM["config"], transport=t), "vm-secret-0000"),
        (DDM, lambda t: DatadogMetricsDriver(DDM["config"], transport=t), "dd-api-key-0000"),
    ],
)
async def test_refused_send_raises_with_status_and_no_credential(
    fixture: dict[str, Any], make: Callable[[Transport], MetricsDriver], secret: str
) -> None:
    transport, _ = replay(fixture, "refused")
    driver = make(transport)
    driver.counter("x")
    with pytest.raises(LaunchwrightError) as info:
        await driver.flush()
    assert info.value.code == "observe.metrics.send"
    assert info.value.context["status"] == fixture["responses"]["refused"]["status"]
    assert secret not in info.value.message


async def test_victoriametrics_body_matches_the_ts_text() -> None:
    transport, requests = replay(VM)
    driver = VictoriaMetricsDriver(VM["config"], transport=transport)
    driver.gauge("disk free%", 1, {"mount-point": 'a "b"\\c\nd'})
    await driver.flush()
    sample = r'disk_free_\{job="api",mount_point="a \\"b\\"\\\\c\\nd"\} 1 \d{13}'
    assert re.fullmatch(rf"# TYPE disk_free_ gauge\n{sample}\n", requests[0].body.decode())


async def test_keeps_a_victoriametrics_counter_as_a_running_total_without_a_failed_send() -> None:
    ok, sent = replay(VM)
    refused, _ = replay(VM, "refused")
    refuse = False

    async def send(request: HttpRequest) -> HttpResponse:
        return await (refused if refuse else ok)(request)

    driver = VictoriaMetricsDriver(VM["config"], transport=send)
    driver.counter("jobs", 2)
    await driver.flush()
    refuse = True
    driver.counter("jobs", 100)
    with pytest.raises(LaunchwrightError) as info:
        await driver.flush()
    assert info.value.code == "observe.metrics.send"
    refuse = False
    driver.counter("jobs", 3)
    await driver.flush()
    lines = [next(x for x in r.body.decode().split("\n") if x.startswith("jobs{")) for r in sent]
    assert [line.split(" ")[1] for line in lines] == ["2", "5"]


@pytest.mark.parametrize("case", config_cases("metrics"))
def test_checks_the_config_of_an_http_metrics_driver(case: dict[str, Any]) -> None:
    refused = refused_key(case["input"]["driver"], case["input"]["config"])
    assert {"refusedKey": refused} == case["expect"]


_logs: dict[int, FakeLogDriver] = {}


def _make_log() -> LogMetricsDriver:
    log = FakeLogDriver()
    driver = LogMetricsDriver({"intervalMs": 0}, log)
    _logs[id(driver)] = log
    return driver


def from_log(log: FakeLogDriver) -> list[SentMetric]:
    out: list[SentMetric] = []
    for line in log.lines:
        assert (line.level, line.msg) == ("info", "metric")
        out.append(cast(SentMetric, line.fields["metric"]))
    return out


test_log_metrics_driver = contract_tests(
    metrics_contract(lambda d: from_log(_logs[id(d)])), _make_log
)

_emf: dict[int, list[str]] = {}


def _make_emf() -> EmfMetricsDriver:
    out: list[str] = []
    driver = EmfMetricsDriver({"namespace": "api", "intervalMs": 0}, write=out.append)
    _emf[id(driver)] = out
    return driver


def from_emf(lines: list[str]) -> list[SentMetric]:
    """Read the EMF lines back. The lines of one histogram merge per name and tags."""
    merged: dict[str, SentMetric] = {}
    for i, text in enumerate(lines):
        doc = json.loads(text)
        [directive] = doc["_aws"]["CloudWatchMetrics"]
        assert directive["Namespace"] == "api"
        assert isinstance(doc["_aws"]["Timestamp"], int)
        [metric] = directive["Metrics"]
        name = metric["Name"]
        tags = {k: doc[k] for k in directive["Dimensions"][0]}
        value = doc[name]
        if isinstance(value, list):
            key = json.dumps([name, tags])
            prev = merged.setdefault(
                key,
                {
                    "type": "histogram",
                    "name": name,
                    "tags": tags,
                    "count": 0,
                    "sum": 0,
                    "min": math.inf,
                    "max": -math.inf,
                },
            )
            prev["count"] = prev.get("count", 0) + len(value)
            prev["sum"] = prev.get("sum", 0) + sum(value)
            prev["min"] = min(prev.get("min", math.inf), *value)
            prev["max"] = max(prev.get("max", -math.inf), *value)
        else:
            kind = "counter" if metric["Unit"] == "Count" else "gauge"
            merged[f"line {i}"] = {"type": kind, "name": name, "tags": tags, "value": value}
    return list(merged.values())


test_emf_metrics_driver = contract_tests(
    metrics_contract(lambda d: from_emf(_emf[id(d)])), _make_emf
)

OTLP = load("otlp")


def _otlp_point(kind: str, name: str, p: dict[str, Any]) -> SentMetric:
    tags = {a["key"]: a["value"]["stringValue"] for a in p["attributes"]}
    assert re.fullmatch(r"\d+", p["timeUnixNano"])
    if kind == "sum":
        return {"type": "counter", "name": name, "tags": tags, "value": p["asDouble"]}
    if kind == "gauge":
        return {"type": "gauge", "name": name, "tags": tags, "value": p["asDouble"]}
    assert sum(int(b) for b in p["bucketCounts"]) == int(p["count"])
    assert len(p["bucketCounts"]) == len(p["explicitBounds"]) + 1
    return {
        "type": "histogram",
        "name": name,
        "tags": tags,
        "count": int(p["count"]),
        "sum": p["sum"],
        "min": p["min"],
        "max": p["max"],
    }


def from_otlp(bodies: list[bytes]) -> list[SentMetric]:
    """Read the OTLP JSON bodies back, one sent metric per data point."""
    out: list[SentMetric] = []
    for body in bodies:
        [rm] = json.loads(body)["resourceMetrics"]
        service = [{"key": "service.name", "value": {"stringValue": "api"}}]
        assert rm["resource"]["attributes"] == service
        [scope] = rm["scopeMetrics"]
        for m in scope["metrics"]:
            kind = "sum" if "sum" in m else "gauge" if "gauge" in m else "histogram"
            if kind == "sum":
                assert m["sum"]["aggregationTemporality"] == 1
                assert m["sum"]["isMonotonic"] is True
            out += [_otlp_point(kind, m["name"], p) for p in m[kind]["dataPoints"]]
    return out


def _make_otlp() -> OtlpMetricsDriver:
    transport, requests = replay(OTLP)
    driver = OtlpMetricsDriver(OTLP["config"], transport=transport)
    _sent[id(driver)] = requests
    return driver


test_otlp_metrics_driver = contract_tests(
    metrics_contract(lambda d: from_otlp([r.body for r in _sent[id(d)]])), _make_otlp
)


async def test_otlp_refused_export_raises_with_no_header_value() -> None:
    transport, _ = replay(OTLP, "refused")
    driver = OtlpMetricsDriver(OTLP["config"], transport=transport)
    driver.counter("x")
    with pytest.raises(LaunchwrightError) as info:
        await driver.flush()
    assert info.value.code == "observe.metrics.send"
    assert info.value.context["status"] == 400
    assert "otlp-key-0000" not in info.value.message


async def test_otlp_value_lands_in_the_first_bucket_whose_bound_is_not_below_it() -> None:
    transport, requests = replay(OTLP)
    driver = OtlpMetricsDriver({**OTLP["config"], "buckets": [10, 100]}, transport=transport)
    for v in (5, 10, 11, 1000):
        driver.histogram("h", v)
    await driver.flush()
    [metric] = json.loads(requests[0].body)["resourceMetrics"][0]["scopeMetrics"][0]["metrics"]
    assert metric["histogram"]["dataPoints"][0]["bucketCounts"] == ["2", "1", "1"]


def test_otlp_body_matches_the_ts_text() -> None:
    """The JSON text of a counter and a histogram, as ``JSON.stringify`` in TS writes it."""
    driver = OtlpMetricsDriver({**OTLP["config"], "buckets": [1.5, 10]})
    series = [
        Series("counter", "jobs", {"queue": "a"}, 1000.4, 2000.5, value=2.0),
        Series("histogram", "ms", {}, 1000, 2000, values=[1.0, 2.5], count=2, sum=3.5),
    ]
    series[1].min, series[1].max = 1.0, 2.5
    text = json.dumps(driver.body(series), separators=(",", ":"), ensure_ascii=False)
    assert text == (
        '{"resourceMetrics":[{"resource":{"attributes":[{"key":"service.name","value":'
        '{"stringValue":"api"}}]},"scopeMetrics":[{"scope":{"name":"@launchwrighthq/observe",'
        '"version":"' + PACKAGE_VERSION + '"},"metrics":[{"name":"jobs","sum":'
        '{"aggregationTemporality":1,'
        '"isMonotonic":true,"dataPoints":[{"attributes":[{"key":"queue","value":{"stringValue":'
        '"a"}}],"startTimeUnixNano":"1000000000","timeUnixNano":"2001000000","asDouble":2}]}},'
        '{"name":"ms","histogram":{"aggregationTemporality":1,"dataPoints":[{"attributes":[],'
        '"startTimeUnixNano":"1000000000","timeUnixNano":"2000000000","count":"2","sum":3.5,'
        '"min":1,"max":2.5,"bucketCounts":["1","1","0"],"explicitBounds":[1.5,10]}]}}]}]}]}'
    )
    assert driver.url() == "http://otel-collector:4318/v1/metrics"


async def test_emf_histogram_of_250_values_is_written_in_lines_of_at_most_100() -> None:
    out: list[str] = []
    driver = EmfMetricsDriver({"intervalMs": 0}, write=out.append)
    for i in range(250):
        driver.histogram("h", i)
    await driver.flush()
    assert [len(json.loads(line)["h"]) for line in out] == [100, 100, 50]


def test_emf_line_matches_the_ts_text() -> None:
    driver = EmfMetricsDriver({"namespace": "api"})
    series = [Series("counter", "jobs", {"queue": "a"}, 1000, 2000.5, value=3.0)]
    assert driver.lines(series) == [
        '{"_aws":{"Timestamp":2001,"CloudWatchMetrics":[{"Namespace":"api","Dimensions":'
        '[["queue"]],"Metrics":[{"Name":"jobs","Unit":"Count"}]}]},"queue":"a","jobs":3}'
    ]
