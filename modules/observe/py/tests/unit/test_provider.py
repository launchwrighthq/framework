import json
import logging
import socket
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any, cast

import pytest
from dishka import Scope, provide
from launchwright.kernel import (
    BootError,
    Clock,
    Provider,
    Stamp,
    SyncContainer,
    SyncRunner,
    Target,
    make_container,
    make_sync_container,
)
from launchwright.observe import (
    REDACT_TERMS,
    ErrorCapture,
    ErrorManager,
    FakeErrorTracker,
    FakeLogDriver,
    FakeMetricsDriver,
    LogManager,
    LogRecord,
    MetricsManager,
    ObserveProvider,
    RedactWords,
    VictoriaLogsDriver,
    VictoriaMetricsDriver,
    redact,
    secret_key_test,
    setup,
)
from launchwright.testing import FakeClock

from ..support.logging_state import kept_logging


async def test_defaults_are_stdout_logs_and_no_error_tracker() -> None:
    container = make_container([ObserveProvider()], {})
    assert (await container.get(LogManager)).driver().name == "stdout"
    assert (await container.get(ErrorManager)).driver().name == "none"
    await container.close()


async def test_fake_drivers_from_settings() -> None:
    container = make_container(
        [ObserveProvider()],
        {"observe": {"logs": {"default": "fake"}, "errors": {"default": "fake"}}},
    )
    logs = await container.get(LogManager)
    stamp = await container.get(Stamp)
    logs.driver().write(LogRecord("info", "hi", fields={"token": "t"}))
    errors = await container.get(ErrorManager)
    await errors.driver().capture(RuntimeError("x"))
    assert cast(Any, logs.driver()).lines[0].fields == {
        "version": stamp.version,
        "release": stamp.release,
        "token": "[redacted]",
    }
    assert len(cast(FakeErrorTracker, errors.driver()).events) == 1
    await container.close()


async def test_gives_the_drivers_version_and_release_of_section_stamp() -> None:
    stamp = Stamp.model_validate(
        {"version": "1.4.0", "release": "1842-a1b2c3d", "builtAt": "2026-11-20T10:31:07+00:00"}
    )
    container = make_container(
        [ObserveProvider()],
        {
            "stamp": stamp.section(),
            "observe": {"logs": {"default": "fake"}, "errors": {"default": "fake"}},
        },
    )
    logs = await container.get(LogManager)
    logs.driver().write(LogRecord("info", "hi"))
    errors = await container.get(ErrorManager)
    await errors.driver().capture(RuntimeError("x"))
    tracker = cast(FakeErrorTracker, errors.driver())
    assert cast(FakeLogDriver, logs.driver()).lines[0].fields == {
        "version": "1.4.0",
        "release": "1842-a1b2c3d",
    }
    assert tracker.release == "1842-a1b2c3d"
    assert [e["release"] for e in tracker.events] == ["1842-a1b2c3d"]
    await container.close()


def test_refuses_the_removed_sentry_release_option_at_boot() -> None:
    sentry = {"dsn": "https://k@errors.example.com/42", "release": "api@1.2.3"}
    settings = {"observe": {"errors": {"default": "sentry", "drivers": {"sentry": sentry}}}}
    with pytest.raises(BootError) as info:
        make_container([ObserveProvider()], settings)
    assert info.value.key == "observe.errors.drivers.sentry.release"
    assert "settings section stamp" in info.value.message


@pytest.mark.parametrize(
    ("settings", "key"),
    [
        ({"errors": {"default": "sentry"}}, "observe.errors.drivers.sentry.dsn"),
        (
            {"errors": {"default": "sentry", "drivers": {"sentry": {"dsn": "https://x.io/1"}}}},
            "observe.errors.drivers.sentry.dsn",
        ),
        ({"logs": {"default": "datadog"}}, "observe.logs.drivers.datadog.apiKey"),
        ({"logs": {"default": "victorialogs"}}, "observe.logs.drivers.victorialogs.url"),
        ({"logs": {"default": "loki"}}, "observe.logs.default"),
        ({"metrics": {"default": "datadog"}}, "observe.metrics.drivers.datadog.apiKey"),
        ({"metrics": {"default": "otlp"}}, "observe.metrics.drivers.otlp.endpoint"),
        (
            {"metrics": {"default": "emf", "drivers": {"victoriametrics": {}}}},
            "observe.metrics.drivers.victoriametrics.url",
        ),
    ],
)
def test_missing_or_bad_key_fails_boot_with_the_key(settings: dict[str, Any], key: str) -> None:
    with pytest.raises(BootError) as info:
        make_container([ObserveProvider()], {"observe": settings}, env_file=".env.production")
    assert info.value.key == key
    assert key in info.value.message
    assert ".env.production" in info.value.message


async def test_a_shared_config_with_the_ts_drivers_boots() -> None:
    settings = {
        "logs": {
            "default": "fake",
            "drivers": {"victorialogs": {"url": "http://victorialogs:9428"}},
        },
        "metrics": {
            "default": "otlp",
            "drivers": {
                "otlp": {"endpoint": "http://otel-collector:4318", "serviceName": "api"},
                "emf": {"namespace": "api"},
                "log": {"intervalMs": 0},
                "datadog": {"apiKey": "k", "site": "datadoghq.eu"},
            },
        },
    }
    container = make_container([ObserveProvider()], {"observe": settings})
    logs = await container.get(LogManager)
    metrics = await container.get(MetricsManager)
    assert [metrics.driver(n).name for n in ("otlp", "emf", "log", "datadog")] == [
        "otlp",
        "emf",
        "log",
        "datadog",
    ]
    assert metrics.driver().name == "otlp"
    log = metrics.driver("log")
    log.counter("jobs", 2)
    await log.flush()
    [line] = cast(FakeLogDriver, logs.driver()).lines
    assert line.msg == "metric"
    stamp = await container.get(Stamp)
    assert line.fields == {
        "version": stamp.version,
        "release": stamp.release,
        "metric": {"type": "counter", "name": "jobs", "tags": {}, "value": 2},
    }
    await container.close()


def test_redaction_rule_matches_the_ts_side() -> None:
    is_secret = secret_key_test()
    for key in ("password", "passwordHash", "client_secret", "apiToken", "X-Auth-Token"):
        assert is_secret(key), key
    assert is_secret("Authorization")
    for key in ("inputTokens", "user", "tokenizer", "authorized"):
        assert not is_secret(key), key
    shared = {"n": 1}
    loop: dict[str, Any] = {"a": shared, "b": shared}
    loop["self"] = loop
    assert redact(loop) == {"a": {"n": 1}, "b": {"n": 1}, "self": "[circular]"}


class IbanWords(Provider):
    """A project that adds the term ``iban`` to the redaction words."""

    scope = Scope.APP

    @provide
    def words(self) -> RedactWords:
        return RedactWords((*REDACT_TERMS, "iban"))


async def test_redacts_by_the_words_that_a_project_provides() -> None:
    container = make_container([ObserveProvider(), IbanWords()], {})
    await container.get(LogManager)
    assert redact({"iban": "DE89", "password": "p", "name": "Ada"}) == {
        "iban": "[redacted]",
        "password": "[redacted]",
        "name": "Ada",
    }
    await container.close()
    # The close gives the default rule its built-in terms back.
    assert redact({"iban": "DE89"}) == {"iban": "DE89"}


class FixedClock(Provider):
    """Gives the container the clock of the test."""

    scope = Scope.APP

    def __init__(self, clock: Clock) -> None:
        super().__init__()
        self._clock = clock

    @provide
    def clock(self) -> Clock:
        return self._clock


type Build = Callable[[dict[str, Any]], SyncContainer]


@pytest.fixture
def runner() -> SyncRunner:
    return SyncRunner()


@pytest.fixture
def worker(tmp_path: Path, clock: FakeClock, runner: SyncRunner) -> Iterator[Build]:
    """Builds the sync container of app ``reports`` with the observe module and ``clock``."""
    (tmp_path / "contracts").mkdir()
    worker = {"command": "acme-worker"}
    reports = {"runtime": "python", "path": "apps/a", "modules": ["observe"]}
    apps = {"apps": {"reports": {**reports, "processes": {"worker": worker}}}}
    (tmp_path / "contracts" / "apps.json").write_text(json.dumps(apps), encoding="utf-8")
    built: list[SyncContainer] = []

    def make(settings: dict[str, Any]) -> SyncContainer:
        container = make_sync_container(
            "reports.worker",
            [ObserveProvider(), FixedClock(clock)],
            {"observe": settings},
            root=tmp_path,
            environ={},
            announce=False,
            runner=runner,
        )
        built.append(container)
        return container

    with kept_logging():
        yield make
        for container in built:
            container.close()


def test_flushes_metrics_of_a_sync_container_at_the_interval_and_at_close(
    worker: Build, clock: FakeClock, runner: SyncRunner
) -> None:
    container = worker({"metrics": {"default": "fake", "drivers": {"fake": {"intervalMs": 50}}}})
    driver = cast(FakeMetricsDriver, container.get(MetricsManager).driver())
    driver.counter("jobs")
    runner.run(clock.advance(0.2))
    driver.counter("jobs", 2)
    container.close()
    assert [(s.name, s.value) for s in driver.series] == [("jobs", 1), ("jobs", 2)]


def test_sends_an_exception_record_of_a_sync_process_to_the_error_tracker(worker: Build) -> None:
    container = worker({"errors": {"default": "fake"}})
    tracker = cast(FakeErrorTracker, container.get(ErrorManager).driver())
    setup("reports.worker", container.get(LogManager), capture=container.get(ErrorCapture))
    try:
        raise RuntimeError("boom")
    except RuntimeError:
        logging.getLogger("acme.jobs").exception("job failed")
    logging.getLogger("launchwright.observe").error("send failed", exc_info=RuntimeError("x"))
    container.close()
    assert [e["tags"] for e in tracker.events] == [
        {"logger": "acme.jobs", "app": "reports", "process": "worker"}
    ]


VICTORIA = {
    "logs": {"drivers": {"victorialogs": {"url": "http://victorialogs:9428"}}},
    "metrics": {"drivers": {"victoriametrics": {"url": "http://victoriametrics:8428"}}},
}


def test_labels_the_logs_and_the_metrics_of_a_process_with_its_target(worker: Build) -> None:
    container = worker(VICTORIA)
    logs = cast(VictoriaLogsDriver, container.get(LogManager).driver("victorialogs"))
    metrics = cast(VictoriaMetricsDriver, container.get(MetricsManager).driver("victoriametrics"))
    assert (container.get(Target).name, logs.settings.service, metrics.labels) == (
        "reports.worker",
        "reports",
        {"instance": f"reports.worker@{socket.gethostname()}"},
    )


async def test_keeps_the_default_labels_in_a_container_without_an_app() -> None:
    container = make_container([ObserveProvider()], {"observe": VICTORIA}, announce=False)
    logs = cast(VictoriaLogsDriver, (await container.get(LogManager)).driver("victorialogs"))
    metrics = (await container.get(MetricsManager)).driver("victoriametrics")
    await container.close()
    assert (logs.settings.service, cast(VictoriaMetricsDriver, metrics).labels) == ("app", {})


def test_flushes_the_log_driver_of_a_sync_container_at_its_close(worker: Build) -> None:
    container = worker({"logs": {"default": "fake"}})
    driver = cast(FakeLogDriver, container.get(LogManager).driver())
    driver.write(LogRecord("info", "job done"))
    container.close()
    assert driver.flushes == 1
