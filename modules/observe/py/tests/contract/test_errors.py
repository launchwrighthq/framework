import json
from pathlib import Path
from typing import Any, cast

import pytest
from launchwright.kernel import DEV_RELEASE, LaunchwrightError, Stamp
from launchwright.kernel.testing import contract_tests
from launchwright.observe import (
    PACKAGE_VERSION,
    ErrorTracker,
    FakeErrorTracker,
    HttpRequest,
    HttpResponse,
    NoneErrorTracker,
    SentryErrorTracker,
    Transport,
    parse_dsn,
)
from launchwright.observe.testing import errors_contract
from pydantic import ValidationError

# The TS tests replay the same recorded fixture. <version> stands for the package version.
FIXTURE: dict[str, Any] = json.loads(
    (Path(__file__).parents[3] / "fixtures" / "replay" / "sentry.json")
    .read_text()
    .replace("<version>", PACKAGE_VERSION)
)
STAMP = Stamp.model_validate(
    {"version": "1.4.0", "release": "1842-a1b2c3d", "builtAt": "2026-11-20T10:31:07+00:00"}
)
DSN: str = FIXTURE["config"]["dsn"]


def replay(outcome: str = "ok") -> tuple[Transport, list[HttpRequest]]:
    """A transport that checks each request against the fixture and replays its response."""
    requests: list[HttpRequest] = []
    expected = FIXTURE["request"]

    async def send(request: HttpRequest) -> HttpResponse:
        assert request.method == expected["method"]
        assert request.url == expected["url"]
        headers = {k.lower(): v for k, v in request.headers.items()}
        for key, value in expected["headers"].items():
            assert headers[key.lower()] == value, key
        requests.append(request)
        response = FIXTURE["responses"][outcome]
        return HttpResponse(response["status"], response["body"].encode())

    return send, requests


def read_envelope(body: bytes) -> dict[str, Any]:
    head, item, payload, rest = body.split(b"\n")
    assert rest == b""
    header = json.loads(head)
    item_header = json.loads(item)
    event: dict[str, Any] = json.loads(payload)
    assert header["event_id"] == event["event_id"]
    assert header["dsn"] == DSN
    assert item_header["type"] == "event"
    assert item_header["length"] == len(payload)
    assert event["platform"] == "python"
    assert event["environment"] == "test"
    assert event["release"] == STAMP.release
    assert event["sdk"] == {"name": "launchwright.observe", "version": PACKAGE_VERSION}
    return event


test_fake_error_tracker = contract_tests(
    errors_contract(lambda d: cast(FakeErrorTracker, d).events, STAMP),
    lambda: FakeErrorTracker(stamp=STAMP),
)
test_none_error_tracker = contract_tests(errors_contract(lambda d: []), NoneErrorTracker)

_sent: dict[int, tuple[SentryErrorTracker, list[HttpRequest]]] = {}


def _make_sentry() -> SentryErrorTracker:
    transport, requests = replay()
    tracker = SentryErrorTracker(FIXTURE["config"], transport=transport, stamp=STAMP)
    _sent[id(tracker)] = (tracker, requests)
    return tracker


def _read_sentry(d: ErrorTracker) -> list[dict[str, Any]]:
    return [read_envelope(r.body) for r in _sent[id(d)][1]]


test_sentry_error_tracker = contract_tests(errors_contract(_read_sentry, STAMP), _make_sentry)


def test_parse_dsn_with_path_prefix_and_port() -> None:
    dsn = parse_dsn("http://key1@glitchtip.local:8000/sub/path/7")
    assert (dsn.public_key, dsn.project_id, dsn.envelope_url) == (
        "key1",
        "7",
        "http://glitchtip.local:8000/sub/path/api/7/envelope/",
    )


@pytest.mark.parametrize(
    "bad", ["not a url", "https://errors.example.com/42", "https://key@errors.example.com/"]
)
def test_bad_dsn_fails_validation_without_the_dsn_in_the_message(bad: str) -> None:
    with pytest.raises(ValidationError) as info:
        SentryErrorTracker({"dsn": bad})
    assert info.value.errors()[0]["loc"] == ("dsn",)
    assert bad not in str(info.value.errors(include_input=False))


async def test_sends_exception_messages_and_strings_scrubbed() -> None:
    transport, requests = replay()
    tracker = SentryErrorTracker(FIXTURE["config"], transport=transport, stamp=STAMP)
    cause = RuntimeError("connect failed: postgres://app:fixture-pw@db:5432/app")
    error = LaunchwrightError(
        "db.connect", "pool down", context={"url": "redis://:fixture-pw@cache/0", "detail": "row"}
    )
    error.__cause__ = cause
    await tracker.capture(
        error, {"extra": {"note": "header Bearer eyJhbGciOi.payload.sig", "params": [42]}}
    )
    body = requests[0].body.decode()
    assert "fixture-pw" not in body
    assert "eyJhbGciOi" not in body
    event = read_envelope(requests[0].body)
    assert [v["value"] for v in event["exception"]["values"]] == [
        "connect failed: postgres://app:[redacted]@db:5432/app",
        "pool down",
    ]
    assert event["extra"] == {
        "note": "header Bearer [redacted]",
        "errorContext": {"url": "redis://:[redacted]@cache/0"},
    }


async def test_refused_envelope_raises_with_status_and_no_key() -> None:
    transport, _ = replay("refused")
    tracker = SentryErrorTracker(FIXTURE["config"], transport=transport)
    with pytest.raises(LaunchwrightError) as info:
        await tracker.capture(RuntimeError("x"))
    assert info.value.code == "observe.errors.send"
    assert info.value.context["status"] == 429
    assert "0123456789abcdef0123456789abcdef" not in info.value.message


async def test_sends_the_stamp_release_and_names_the_framework_release_version() -> None:
    sent: list[HttpRequest] = []

    async def send(request: HttpRequest) -> HttpResponse:
        sent.append(request)
        return HttpResponse(200, b"{}")

    # The pyproject holds 0.0.0 between releases; the root VERSION file holds the release version.
    version = (Path(__file__).parents[5] / "VERSION").read_text().strip()
    await SentryErrorTracker({"dsn": DSN}, transport=send, stamp=STAMP).capture(RuntimeError("x"))
    await SentryErrorTracker({"dsn": DSN}, transport=send).capture(RuntimeError("y"))
    events = [json.loads(r.body.split(b"\n")[2]) for r in sent]
    assert [e["release"] for e in events] == [STAMP.release, DEV_RELEASE]
    assert events[0]["sdk"]["version"] == version
    assert f"sentry_client=launchwright.observe/{version}," in sent[0].headers["x-sentry-auth"]


def test_refuses_the_removed_release_option_and_names_the_stamp() -> None:
    with pytest.raises(ValidationError) as info:
        SentryErrorTracker({"dsn": DSN, "release": "api@1.2.3"})
    [error] = info.value.errors()
    assert error["loc"] == ("release",)
    assert "settings section stamp" in error["msg"]
