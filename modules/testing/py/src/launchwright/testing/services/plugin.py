"""The pytest plugin of launchwright-testing, loaded by the ``pytest11`` entry point.

A test file under ``tests/<tier>/`` gets the tier marker, the timeout, the shuffle and the guards.
In a strict run, any other test file fails collection and a skip fails. A run is strict when
``lw test`` started it (``LW_TEST_RUN``) or when the ini option ``lw_strict`` is true. With
the ini option ``lw_parametrize_rows``, a strict run also fails a parametrize table over the row
limit outside the contract tier: a contract suite and a shared case file load their rows from
fixture files, which is the place for a large table. A test that marks ``needs(...)`` fails the run
at collection when the host lacks a capability (``testing.capability.missing``), in every run.
"""

from __future__ import annotations

import os
import re
from collections.abc import Callable, Generator, Iterator, Mapping, Sized
from pathlib import Path
from typing import Any

import pytest
from _pytest.config.findpaths import parse_override_ini
from launchwright.kernel import LaunchwrightError
from launchwright.testing.services import capabilities
from launchwright.testing.services.clock import FakeClock
from launchwright.testing.services.guards import TIERS, guarded, install, running, tier_of
from launchwright.testing.services.lanes import Lane, runner_lane
from launchwright.testing.services.lint import MAX_PARAMETRIZE_ROWS
from launchwright.testing.services.live import MARKER as LIVE
from launchwright.testing.services.order import (
    load_durations,
    order_items,
    resolve_seed,
    set_run_seed,
)
from launchwright.testing.services.record import JUNIT, RunRecorder
from launchwright.testing.services.workers import GIB, WorkerReport, worker_count

TIMEOUT_SECONDS = 300
NEEDS = "needs"
SPEC_REASON = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]*: \S")
INI = {
    "strict_markers": "true",
    "strict_config": "true",
    "xfail_strict": "true",
}
ASYNCIO_INI = {"asyncio_mode": "auto", "asyncio_default_fixture_loop_scope": "function"}
XDIST_FLAGS = ("-n", "--numprocesses", "--dist", "--pdb", "--trace")

TIER = pytest.StashKey[str]()
SEED = pytest.StashKey[int]()
REPORT = pytest.StashKey[WorkerReport]()
DURATIONS = pytest.StashKey[dict[str, float]]()
PROVIDERS = pytest.StashKey[frozenset[str]]()
STRICT = pytest.StashKey[bool]()


def _usage(error: LaunchwrightError) -> pytest.UsageError:
    return pytest.UsageError(f"{error.code}: {error.message}")


def _apply_ini(config: pytest.Config, values: Mapping[str, str]) -> None:
    """Set the ini values that the user did not give with ``-o``. The framework owns them."""
    inicfg = config._inicfg
    for name, value in parse_override_ini([f"{k}={v}" for k, v in values.items()]).items():
        current = inicfg.get(name)
        if current is None or current.origin != "override":
            inicfg[name] = value
    config._inicache.clear()


def _wants_xdist(config: pytest.Config, args: list[str]) -> bool:
    if not config.pluginmanager.has_plugin("xdist"):
        return False
    return not any(arg.startswith(XDIST_FLAGS) for arg in args)


def _strict(config: pytest.Config) -> bool:
    """True in a run of ``lw test`` (``LW_TEST_RUN``) or with the ini option ``lw_strict``."""
    if STRICT not in config.stash:
        config.stash[STRICT] = bool(os.environ.get("LW_TEST_RUN")) or bool(
            config.getini("lw_strict")
        )
    return config.stash[STRICT]


def _release(lane: Lane) -> None:
    lane.release()
    os.environ.pop("LW_TEST_LANE", None)


@pytest.hookimpl(tryfirst=True)
def pytest_load_initial_conftests(
    early_config: pytest.Config, parser: pytest.Parser, args: list[str]
) -> None:
    if _strict(early_config):
        _apply_ini(early_config, INI)
    if early_config.pluginmanager.has_plugin("asyncio"):
        _apply_ini(early_config, ASYNCIO_INI)
    if not any(arg.startswith("--import-mode") for arg in args):
        args[:0] = ["--import-mode=importlib"]
        early_config.known_args_namespace.importmode = "importlib"
    if "PYTEST_XDIST_WORKER" in os.environ:
        return
    try:
        report = worker_count()
        lane = runner_lane(os.environ, Path.cwd())
    except LaunchwrightError as error:
        raise _usage(error) from error
    if lane is not None:
        early_config.add_cleanup(lambda: _release(lane))
    early_config.stash[REPORT] = report
    record = os.environ.get("LW_TEST_RECORD_DIR")
    if record and not any(arg.startswith(("--junitxml", "--junit-xml")) for arg in args):
        args[:0] = [f"--junitxml={Path(record) / JUNIT}"]
    if report.workers > 1 and _wants_xdist(early_config, args):
        args[:0] = ["-n", str(report.workers), "--dist", "loadfile"]


def pytest_addoption(parser: pytest.Parser) -> None:
    parser.addini(
        "lw_strict",
        type="bool",
        default=False,
        help="Check the layout, refuse skips and set the strict options in a plain pytest run.",
    )
    parser.addini(
        "lw_parametrize_rows",
        type="bool",
        default=False,
        help="In a strict run, fail a parametrize table over the row limit (not in contract).",
    )
    parser.getgroup("launchwright").addoption(
        "--live",
        action="append",
        default=[],
        metavar="PROVIDER",
        help="Collect the live tests of these providers (comma list). LW_TEST_LIVE adds more.",
    )


def pytest_configure(config: pytest.Config) -> None:
    for tier in TIERS:
        if tier != LIVE:
            config.addinivalue_line(
                "markers", f"{tier}: the {tier} tier, set by the plugin from the folder"
            )
    config.addinivalue_line(
        "markers", f"{LIVE}(provider): the live tier, one provider, collected with --live"
    )
    config.addinivalue_line(
        "markers",
        f"{NEEDS}(*capabilities): host capabilities of the test, for example nft, ip and "
        "cgroup2-delegated; a missing one fails the run at collection",
    )
    try:
        workerinput = getattr(config, "workerinput", None)
        seed = (
            workerinput["lw_test_seed"]
            if workerinput
            else resolve_seed(os.environ.get("LW_TEST_SEED"))
        )
        durations = os.environ.get("LW_TEST_DURATIONS")
        config.stash[DURATIONS] = (
            load_durations(Path(durations), config.rootpath) if durations else {}
        )
    except LaunchwrightError as error:
        raise _usage(error) from error
    config.stash[SEED] = seed
    set_run_seed(seed)
    record = os.environ.get("LW_TEST_RECORD_DIR")
    if record and not workerinput:
        recorder = RunRecorder(Path(record), config.rootpath, seed, config.stash.get(REPORT, None))
        config.pluginmanager.register(recorder, "launchwright-record")
    names = [*config.getoption("live"), os.environ.get("LW_TEST_LIVE", "")]
    config.stash[PROVIDERS] = frozenset(p.strip() for n in names for p in n.split(",") if p.strip())


@pytest.hookimpl(optionalhook=True)
def pytest_configure_node(node: Any) -> None:
    """Give each xdist worker the seed of the controller."""
    node.workerinput["lw_test_seed"] = node.config.stash[SEED]


def pytest_report_header(config: pytest.Config) -> str | None:
    report = config.stash.get(REPORT, None)
    if report is None:
        return None
    unset = "unset"
    return (
        f"lw: seed {config.stash[SEED]}, workers {report.workers} (cpus {report.cpus}, "
        f"memory {report.memory / GIB:.1f} GiB, cap {report.cap}, "
        f"LW_TEST_WORKERS {unset if report.env is None else report.env}, "
        f"DEVBOX_TOKENS {unset if report.devbox is None else report.devbox})"
    )


class LayoutViolation(pytest.File):
    """A test file outside a tier folder. Its collection fails with ``testing.layout``."""

    def collect(self) -> list[pytest.Item | pytest.Collector]:
        where = (
            self.path.relative_to(self.config.rootpath)
            if self.path.is_relative_to(self.config.rootpath)
            else self.path
        )
        raise LaunchwrightError(
            "testing.layout",
            f"{where.as_posix()} is outside a tier folder. Move it to tests/<tier>/, "
            f"where <tier> is one of {', '.join(TIERS)}.",
        )

    def repr_failure(self, excinfo: pytest.ExceptionInfo[BaseException]) -> str:  # type: ignore[override]
        error = excinfo.value
        if isinstance(error, LaunchwrightError):
            return f"{error.code}: {error.message}"
        return str(super().repr_failure(excinfo))


def _tier(config: pytest.Config, path: Path) -> str | None:
    return tier_of(path, config.rootpath)


@pytest.hookimpl(tryfirst=True)
def pytest_pycollect_makemodule(
    module_path: Path, parent: pytest.Collector
) -> pytest.Collector | None:
    config = parent.config
    if _strict(config) and _tier(config, module_path) is None:
        return LayoutViolation.from_parent(parent, path=module_path)
    return None


def _parametrize_rows(mark: pytest.Mark) -> int | None:
    """The parameter sets of one ``parametrize`` marker, or None for a table without a length."""
    values = mark.args[1] if len(mark.args) > 1 else mark.kwargs.get("argvalues")
    return len(values) if isinstance(values, Sized) else None


def _counts_rows(item: pytest.Item, tier: str) -> bool:
    return tier != "contract" and bool(item.config.getini("lw_parametrize_rows"))


def _item_problems(item: pytest.Item, tier: str) -> Iterator[str]:
    name = item.nodeid
    for mark in item.iter_markers("parametrize") if _counts_rows(item, tier) else ():
        rows = _parametrize_rows(mark)
        if rows is not None and rows > MAX_PARAMETRIZE_ROWS:
            yield (
                f"testing.parametrize.rows: {name.split('[', 1)[0]} has a parametrize table of "
                f"{rows} rows, over the limit of {MAX_PARAMETRIZE_ROWS}. "
                "Use sweep(cases, fn) from launchwright.testing for a larger table."
            )
    for mark in item.iter_markers():
        if mark.name in TIERS and mark.name != LIVE:
            yield (
                f"testing.layout: {name} marks itself {mark.name}. "
                "The folder sets the tier: remove the marker."
            )
    for mark in item.iter_markers("xfail"):
        reason = str(mark.kwargs.get("reason", ""))
        if mark.kwargs.get("strict") is not True:
            yield (
                f"testing.skip: {name} has an xfail without strict=True. "
                "Write pytest.mark.xfail(strict=True, reason='SPEC-ID: text')."
            )
        elif mark.kwargs.get("run", True) is not True:
            yield (
                f"testing.skip: {name} has an xfail with run=False, so the test never runs. "
                "Remove run=False: a strict xfail runs and fails the run when it passes."
            )
        elif not SPEC_REASON.match(reason):
            yield (
                f"testing.skip: {name} has an xfail reason without a spec ID ({reason!r}). "
                "Write reason='SPEC-ID: text'."
            )
    lives = list(item.iter_markers(LIVE))
    if tier == LIVE and not lives:
        yield (
            f'testing.layout: {name} is in tests/live/ without a provider. Add @live("<provider>").'
        )
    if tier != LIVE and lives:
        yield f"testing.layout: {name} uses live(...) outside tests/live/. Move it to tests/live/."


@pytest.hookimpl(wrapper=True)
def pytest_make_collect_report(
    collector: pytest.Collector,
) -> Generator[None, pytest.CollectReport, pytest.CollectReport]:
    report = yield
    tier = (
        _tier(collector.config, collector.path)
        if isinstance(collector, pytest.Module | pytest.Class)
        else None
    )
    if tier is None or not _strict(collector.config):
        return report
    if report.skipped:
        report.outcome = "failed"
        report.longrepr = (
            f"testing.skip: {collector.nodeid} skips at import. "
            "A test file never skips: fix the cause."
        )
        return report
    problems = list(
        dict.fromkeys(
            p
            for item in report.result
            if isinstance(item, pytest.Item)
            for p in _item_problems(item, tier)
        )
    )
    if problems:
        report.outcome = "failed"
        report.longrepr = "\n".join(problems)
        report.result = []
    return report


def pytest_sessionstart(session: pytest.Session) -> None:
    """Wrap the network and process functions before collection imports any test module."""
    install()


def _file_of(item: pytest.Item) -> str:
    return item.nodeid.split("::", 1)[0]


def pytest_collection_modifyitems(config: pytest.Config, items: list[pytest.Item]) -> None:
    providers = config.stash[PROVIDERS]
    kept: list[pytest.Item] = []
    for item in items:
        live = item.get_closest_marker(LIVE)
        if live is not None and (not live.args or live.args[0] not in providers):
            continue
        tier = _tier(config, item.path)
        if tier is not None:
            item.stash[TIER] = tier
            if tier != LIVE:
                item.add_marker(getattr(pytest.mark, tier))
            item.add_marker(pytest.mark.timeout(TIMEOUT_SECONDS, method="signal"), append=False)
        kept.append(item)
    _check_capabilities(kept)
    tiered = {_file_of(item) for item in kept if TIER in item.stash}
    durations = config.stash[DURATIONS]
    items[:] = order_items(
        kept,
        file_of=_file_of,
        shuffled=tiered.__contains__,
        durations=durations,
        seed=config.stash[SEED],
    )


def _check_capabilities(items: list[pytest.Item]) -> None:
    """Probe each capability that a test marks with ``needs`` once. A missing one stops the run."""
    declared = {
        item.nodeid: [str(name) for mark in item.iter_markers(NEEDS) for name in mark.args]
        for item in items
    }
    found = capabilities.check_capabilities(
        {test: names for test, names in declared.items() if names},
        capabilities.PROBES,
        capabilities.present_from_env(os.environ),
    )
    if found.error is not None:
        raise _usage(found.error)


def _worker_root(config: pytest.Config) -> Path:
    factory = getattr(config, "_tmp_path_factory", None)
    if not isinstance(factory, pytest.TempPathFactory):
        raise LaunchwrightError("testing.fs", "The tmp_path plugin is off. Remove -p no:tmpdir.")
    return factory.getbasetemp()


@pytest.hookimpl(wrapper=True)
def pytest_runtest_protocol(
    item: pytest.Item, nextitem: pytest.Item | None
) -> Generator[None, object, object]:
    tier = item.stash.get(TIER, None)
    with running(item.path):
        if tier is None:
            return (yield)
        live = item.get_closest_marker(LIVE)
        provider = str(live.args[0]) if tier == LIVE and live and live.args else None
        with guarded(tier, _worker_root(item.config), item.path, provider):
            return (yield)


def _skip_reason(report: pytest.TestReport) -> str:
    longrepr = report.longrepr
    if isinstance(longrepr, tuple) and len(longrepr) == 3:
        return str(longrepr[2]).removeprefix("Skipped: ")
    return str(longrepr)


@pytest.hookimpl(wrapper=True)
def pytest_runtest_makereport(
    item: pytest.Item, call: pytest.CallInfo[None]
) -> Generator[None, pytest.TestReport, pytest.TestReport]:
    report = yield
    if TIER not in item.stash or not report.skipped or not _strict(item.config):
        return report
    was_xfail = getattr(report, "wasxfail", None)
    if was_xfail is not None and str(was_xfail).startswith("[NOTRUN]"):
        del report.wasxfail
        report.outcome = "failed"
        report.longrepr = (
            f"testing.skip: {item.nodeid} is an xfail with run=False and never ran. "
            "Remove run=False: a strict xfail runs and fails the run when it passes."
        )
        return report
    if was_xfail is not None and item.get_closest_marker("xfail") is not None:
        return report
    reason = _skip_reason(report)
    report.outcome = "failed"
    report.longrepr = (
        f"testing.skip: {item.nodeid} skipped ({reason}). A test never skips: fix the cause, "
        "or move a provider test to tests/live/."
    )
    return report


@pytest.fixture
def clock() -> FakeClock:
    """A ``FakeClock`` at 2026-01-01T00:00:00Z."""
    return FakeClock()


@pytest.fixture
def seed(request: pytest.FixtureRequest) -> int:
    """The run seed. ``LW_TEST_SEED`` repeats a run."""
    return request.config.stash[SEED]


@pytest.fixture
def env(monkeypatch: pytest.MonkeyPatch) -> Callable[[Mapping[str, str | None]], None]:
    """Set variables for one test. ``None`` removes a variable. The values return after the test."""

    def apply(values: Mapping[str, str | None]) -> None:
        for name, value in values.items():
            if value is None:
                monkeypatch.delenv(name, raising=False)
            else:
                monkeypatch.setenv(name, value)

    return apply
