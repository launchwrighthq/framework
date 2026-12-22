"""The contract suites of the Python drivers. The case names match the TS suites."""

from __future__ import annotations

import json
import math
from collections.abc import Callable
from datetime import UTC, datetime
from typing import Any

from launchwright.kernel import (
    DEV_RELEASE,
    RELEASE_ID,
    SEMVER,
    LaunchwrightError,
    Stamp,
    SystemClock,
    module_fixture,
)
from launchwright.kernel.testing import ContractCase, ContractSuite, define_contract
from launchwright.observe.drivers.errors.contract import SPEC_VERSION as ERRORS_SPEC
from launchwright.observe.drivers.errors.contract import ErrorTracker
from launchwright.observe.drivers.log.contract import SPEC_VERSION as LOG_SPEC
from launchwright.observe.drivers.log.contract import LogDriver, LogLine, LogRecord
from launchwright.observe.drivers.metrics.contract import SPEC_VERSION as METRICS_SPEC
from launchwright.observe.drivers.metrics.contract import MetricsDriver

CASES = module_fixture("launchwright.observe", "contract")

SECRETS = ("hunter2", "tok-123", "shh-456", "Bearer abc.def")
"""Secret values that the redaction cases use. None of them may reach a sink."""


def _no_secret(sent: object) -> None:
    text = json.dumps(sent, default=str)
    for secret in SECRETS:
        assert secret not in text, f"a secret value reached the sink: {secret[:3]}..."


def _own_fields(line: LogLine) -> dict[str, Any]:
    """The fields of a line without ``version`` and ``release``, which the stamp case checks."""
    return {k: v for k, v in line.fields.items() if k not in ("version", "release")}


def _check_release(release: object, stamp: Stamp | None) -> None:
    if stamp is not None:
        assert release == stamp.release
    else:
        assert release == DEV_RELEASE or RELEASE_ID.match(str(release))


def log_contract(
    sent: Callable[[LogDriver], list[LogLine]], stamp: Stamp | None = None
) -> ContractSuite[LogDriver]:
    """The log driver contract. ``sent`` reads back the lines that the driver delivered.

    ``stamp`` is the stamp that the factory gives its drivers. Without it, the shape is checked.
    """

    def delivers(d: LogDriver) -> None:
        d.write(
            LogRecord(
                "info",
                "user signed in",
                datetime(2026, 11, 11, 12, tzinfo=UTC),
                {"userId": "u1", "n": 2},
            )
        )
        d.flush()
        assert [LogLine(x.level, x.time, x.msg, _own_fields(x)) for x in sent(d)] == [
            LogLine("info", "2026-11-11T12:00:00.000Z", "user signed in", {"userId": "u1", "n": 2})
        ]

    def stamped(d: LogDriver) -> None:
        d.write(LogRecord("info", "one"))
        d.write(LogRecord("warn", "two", fields={"version": "x", "release": "y", "n": 1}))
        d.flush()
        lines = sent(d)
        assert len(lines) == 2
        for line in lines:
            if stamp is not None:
                assert line.fields["version"] == stamp.version
            else:
                assert SEMVER.match(str(line.fields["version"]))
            _check_release(line.fields["release"], stamp)
        assert _own_fields(lines[1]) == {"n": 1}

    def redacts(d: LogDriver) -> None:
        fields: dict[str, Any] = {
            "password": "hunter2",
            "apiToken": "tok-123",
            "nested": {"client_secret": "shh-456", "headers": {"Authorization": "Bearer abc.def"}},
            "list": [{"token": "tok-123"}],
            "inputTokens": 12,
        }
        d.write(LogRecord("warn", "login", fields=fields))
        d.flush()
        [line] = sent(d)
        assert _own_fields(line) == {
            "password": "[redacted]",
            "apiToken": "[redacted]",
            "nested": {"client_secret": "[redacted]", "headers": {"Authorization": "[redacted]"}},
            "list": [{"token": "[redacted]"}],
            "inputTokens": 12,
        }
        _no_secret([line.fields for line in sent(d)])

    def keeps_order(d: LogDriver) -> None:
        d.write(LogRecord("debug", "one"))
        d.write(LogRecord("warn", "two"))
        d.write(LogRecord("error", "three"))
        d.flush()
        assert [(line.level, line.msg) for line in sent(d)] == [
            ("debug", "one"),
            ("warn", "two"),
            ("error", "three"),
        ]

    def flush_empty(d: LogDriver) -> None:
        d.flush()
        assert sent(d) == []

    def keeps_error(d: LogDriver) -> None:
        d.write(LogRecord("error", "failed", fields={"err": TypeError("boom")}))
        d.flush()
        [line] = sent(d)
        assert line.fields["err"]["name"] == "TypeError"
        assert line.fields["err"]["message"] == "boom"

    def current_time(d: LogDriver) -> None:
        before = SystemClock().timestamp()
        d.write(LogRecord("info", "now"))
        d.flush()
        after = SystemClock().timestamp()
        [line] = sent(d)
        t = datetime.fromisoformat(line.time.replace("Z", "+00:00")).timestamp()
        assert before - 0.002 <= t <= after + 0.002

    return define_contract(
        "observe.logs",
        LOG_SPEC,
        [
            ContractCase("write and flush deliver level, msg, time and fields", delivers),
            ContractCase(
                "every line carries version and release of the stamp, and a field does not replace them",  # noqa: E501
                stamped,
            ),
            ContractCase(
                "redacts password, secret, token and authorization keys at any depth before it sends",  # noqa: E501
                redacts,
            ),
            ContractCase("keeps the order and the level of each record", keeps_order),
            ContractCase("flush with nothing written sends nothing", flush_empty),
            ContractCase("an Error in the fields keeps its name and message", keeps_error),
            ContractCase("a record without a time gets the current time", current_time),
        ],
        cases_file=CASES / "logs.cases.json",
    )


type SentMetric = dict[str, Any]
"""One series as a sink received it: ``type``, ``name``, ``tags``, then ``value`` for a counter or
a gauge, or ``count``, ``sum``, ``min`` and ``max`` for a histogram."""


def _by_key(m: SentMetric) -> str:
    return json.dumps([m["type"], m["name"], sorted(m["tags"].items())])


def metrics_contract(
    sent: Callable[[MetricsDriver], list[SentMetric]],
) -> ContractSuite[MetricsDriver]:
    """The metrics driver contract. ``sent`` reads back the series that the driver delivered.

    A driver without the ``export`` capability must deliver nothing.
    """

    def delivered(d: MetricsDriver, expected: list[SentMetric]) -> None:
        got = sorted(sent(d), key=_by_key)
        assert got == (sorted(expected, key=_by_key) if d.supports("export") else [])

    async def counter_sum(d: MetricsDriver) -> None:
        d.counter("requests", 1, {"route": "/a"})
        d.counter("requests", 1, {"route": "/a"})
        d.counter("requests", 3, {"route": "/b"})
        await d.flush()
        delivered(
            d,
            [
                {"type": "counter", "name": "requests", "tags": {"route": "/a"}, "value": 2},
                {"type": "counter", "name": "requests", "tags": {"route": "/b"}, "value": 3},
            ],
        )

    async def counter_one(d: MetricsDriver) -> None:
        d.counter("jobs")
        await d.flush()
        delivered(d, [{"type": "counter", "name": "jobs", "tags": {}, "value": 1}])

    async def gauge_last(d: MetricsDriver) -> None:
        d.gauge("queue.depth", 7)
        d.gauge("queue.depth", 4)
        await d.flush()
        delivered(d, [{"type": "gauge", "name": "queue.depth", "tags": {}, "value": 4}])

    async def histogram(d: MetricsDriver) -> None:
        for v in (12, 30, 3):
            d.histogram("latency.ms", v, {"route": "/a"})
        await d.flush()
        delivered(
            d,
            [
                {
                    "type": "histogram",
                    "name": "latency.ms",
                    "tags": {"route": "/a"},
                    "count": 3,
                    "sum": 45,
                    "min": 3,
                    "max": 30,
                }
            ],
        )

    async def new_interval(d: MetricsDriver) -> None:
        d.counter("requests", 2)
        await d.flush()
        await d.flush()
        d.counter("requests", 5)
        await d.flush()
        delivered(
            d,
            [
                {"type": "counter", "name": "requests", "tags": {}, "value": 2},
                {"type": "counter", "name": "requests", "tags": {}, "value": 5},
            ],
        )

    def invalid(d: MetricsDriver) -> None:
        def code(f: Callable[[], None]) -> str | None:
            try:
                f()
            except LaunchwrightError as e:
                return e.code
            return None

        assert code(lambda: d.counter("", 1)) == "observe.metrics.invalid"
        assert code(lambda: d.gauge("g", math.nan)) == "observe.metrics.invalid"
        assert code(lambda: d.histogram("h", math.inf)) == "observe.metrics.invalid"

    async def redacts(d: MetricsDriver) -> None:
        d.counter("calls", 1, {"token": "tok-123", "route": "/a"})
        await d.flush()
        delivered(
            d,
            [
                {
                    "type": "counter",
                    "name": "calls",
                    "tags": {"token": "[redacted]", "route": "/a"},
                    "value": 1,
                }
            ],
        )
        _no_secret(sent(d))

    return define_contract(
        "observe.metrics",
        METRICS_SPEC,
        [
            ContractCase("a counter sends the sum per name and tags", counter_sum),
            ContractCase("a counter without a value counts 1", counter_one),
            ContractCase("a gauge sends the last value", gauge_last),
            ContractCase("a histogram sends count, sum, min and max", histogram),
            ContractCase("flush starts a new interval", new_interval),
            ContractCase(
                "an empty name or a value that is not finite throws observe.metrics.invalid",
                invalid,
            ),
            ContractCase("a tag with a secret key name is redacted", redacts),
        ],
        cases_file=CASES / "metrics.cases.json",
    )


def _raised() -> BaseException:
    """An error with a cause and a traceback, raised and caught."""
    try:
        try:
            raise ValueError("disk full")
        except ValueError as root:
            raise RuntimeError("save failed") from root
    except RuntimeError as error:
        return error


async def _hides_url_secrets(
    d: ErrorTracker, one: Callable[[ErrorTracker], dict[str, Any] | None]
) -> None:
    await d.capture(
        RuntimeError("GET /login?token=tok-123&page=2 failed"),
        {
            "tags": {"target": "https://app.example.com/login?page=2&code=shh-456"},
            "request": {"method": "GET", "url": "/login?token=tok-123&page=2"},
        },
    )
    event = one(d)
    if event is None:
        return
    value = event["exception"]["values"][0]["value"]
    assert value == "GET /login?token=[scrubbed]&page=2 failed"
    assert event["tags"]["target"] == "https://app.example.com/login?page=2&code=[scrubbed]"
    assert event["request"] == {"method": "GET", "url": "/login?token=[scrubbed]&page=2"}
    _no_secret(event)


def errors_contract(
    sent: Callable[[ErrorTracker], list[dict[str, Any]]], stamp: Stamp | None = None
) -> ContractSuite[ErrorTracker]:
    """The error tracker contract. ``sent`` reads back the events in the Sentry event format.

    A tracker without the ``export`` capability must deliver nothing. ``stamp`` is the stamp that
    the factory gives its trackers. Without it, the shape of the release is checked.
    """

    def one(d: ErrorTracker) -> dict[str, Any] | None:
        events = sent(d)
        if not d.supports("export"):
            assert events == []
            return None
        assert len(events) == 1
        return events[0]

    async def event_id(d: ErrorTracker) -> None:
        eid = await d.capture(RuntimeError("boom"))
        assert len(eid) == 32
        assert all(c in "0123456789abcdef" for c in eid)
        event = one(d)
        if event is not None:
            assert event["event_id"] == eid

    async def release(d: ErrorTracker) -> None:
        await d.capture(RuntimeError("boom"))
        event = one(d)
        if event is not None:
            _check_release(event.get("release"), stamp)

    async def chain(d: ErrorTracker) -> None:
        await d.capture(_raised())
        event = one(d)
        if event is None:
            return
        values = event["exception"]["values"]
        assert [(v["type"], v["value"]) for v in values] == [
            ("ValueError", "disk full"),
            ("RuntimeError", "save failed"),
        ]
        frames = values[1]["stacktrace"]["frames"]
        assert frames
        assert all(isinstance(f["filename"], str) for f in frames)

    async def not_an_error(d: ErrorTracker) -> None:
        await d.capture("plain text")
        event = one(d)
        if event is not None:
            assert event["exception"]["values"] == [{"type": "Error", "value": "plain text"}]

    async def context(d: ErrorTracker) -> None:
        await d.capture(RuntimeError("a"))
        await d.capture(
            RuntimeError("b"),
            {
                "level": "warning",
                "tags": {"area": "billing"},
                "user": {"id": "u1"},
                "extra": {"attempt": 2},
            },
        )
        events = sent(d)
        if not d.supports("export"):
            assert events == []
            return
        assert [e["level"] for e in events] == ["error", "warning"]
        assert events[1]["tags"] == {"area": "billing"}
        assert events[1]["user"] == {"id": "u1"}
        assert events[1]["extra"] == {"attempt": 2}

    async def redacts(d: ErrorTracker) -> None:
        await d.capture(
            RuntimeError("denied"),
            {
                "tags": {"token": "tok-123"},
                "extra": {"password": "hunter2", "nested": {"client_secret": "shh-456"}},
                "request": {
                    "method": "POST",
                    "url": "/login",
                    "headers": {"Authorization": "Bearer abc.def"},
                },
            },
        )
        event = one(d)
        if event is None:
            return
        assert event["tags"]["token"] == "[redacted]"
        assert event["extra"] == {
            "password": "[redacted]",
            "nested": {"client_secret": "[redacted]"},
        }
        assert event["request"] == {
            "method": "POST",
            "url": "/login",
            "headers": {"Authorization": "[redacted]"},
        }
        _no_secret(event)

    async def url_params(d: ErrorTracker) -> None:
        await _hides_url_secrets(d, one)

    async def lw_error(d: ErrorTracker) -> None:
        await d.capture(
            LaunchwrightError(
                "billing.declined", "card declined", context={"plan": "pro", "apiToken": "tok-123"}
            )
        )
        event = one(d)
        if event is None:
            return
        assert event["tags"]["error.code"] == "billing.declined"
        assert event["extra"]["errorContext"] == {"plan": "pro", "apiToken": "[redacted]"}

    return define_contract(
        "observe.errors",
        ERRORS_SPEC,
        [
            ContractCase("capture returns a 32 hex event id, and the sent event has it", event_id),
            ContractCase("the sent event carries the release id of the stamp", release),
            ContractCase(
                "the exception chain lists the oldest cause first and the thrown error last", chain
            ),
            ContractCase(
                "a thrown value that is not an Error becomes type Error with the value as text",
                not_an_error,
            ),
            ContractCase(
                "the level is error by default, and the context gives level, tags, user and extra",
                context,
            ),
            ContractCase(
                "redacts secret keys in extra, tags and request headers before it sends", redacts
            ),
            ContractCase(
                "keeps the query of a URL and hides the value of each secret parameter", url_params
            ),
            ContractCase(
                "a LaunchwrightError adds the tag error.code and its context as extra.errorContext",
                lw_error,
            ),
        ],
        cases_file=CASES / "errors.cases.json",
    )
