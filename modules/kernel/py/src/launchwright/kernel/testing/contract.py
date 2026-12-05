"""Driver contract suites. Every driver of a kind runs the same suite."""

from __future__ import annotations

import asyncio
import inspect
import json
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from ..driver import Driver
from ..errors import LaunchwrightError


@dataclass(frozen=True)
class ContractCase[D: Driver]:
    """One check of a driver. ``run`` may be sync or async."""

    name: str
    run: Callable[[D], Awaitable[None] | None]


@dataclass(frozen=True)
class ContractSuite[D: Driver]:
    kind: str
    spec_version: str
    cases: tuple[ContractCase[D], ...]


def _read_cases_file(path: Path, kind: str, spec_version: str) -> list[dict[str, Any]]:
    def invalid(reason: str) -> LaunchwrightError:
        return LaunchwrightError(
            "kernel.contract.invalid",
            f"the cases file {path} {reason}",
            context={"file": str(path), "kind": kind},
        )

    try:
        parsed = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        raise LaunchwrightError(
            "kernel.contract.invalid",
            f"cannot read the cases file {path}",
            context={"file": str(path), "kind": kind},
        ) from e
    if parsed.get("kind") != kind:
        raise invalid(f"has kind '{parsed.get('kind')}', the suite has kind '{kind}'")
    if parsed.get("specVersion") != spec_version:
        raise invalid(
            f"has specVersion '{parsed.get('specVersion')}', "
            f"the suite has spec_version '{spec_version}'"
        )
    cases: list[dict[str, Any]] = parsed.get("cases", [])
    names = [c["name"] for c in cases]
    for name in names:
        if names.count(name) > 1:
            raise invalid(f"lists the case '{name}' twice")
    return cases


def _is_number(value: Any) -> bool:
    return isinstance(value, int | float) and not isinstance(value, bool)


def _strict_equal(actual: Any, expected: Any) -> bool:
    """Equal with the JSON types checked: ``True`` does not equal ``1``. Like ``toEqual``."""
    if isinstance(expected, dict):
        return (
            isinstance(actual, dict)
            and actual.keys() == expected.keys()
            and all(_strict_equal(actual[k], v) for k, v in expected.items())
        )
    if isinstance(expected, list):
        return (
            isinstance(actual, list)
            and len(actual) == len(expected)
            and all(_strict_equal(a, e) for a, e in zip(actual, expected, strict=True))
        )
    if _is_number(expected):
        return _is_number(actual) and bool(actual == expected)
    return type(actual) is type(expected) and bool(actual == expected)


def _subset(actual: Any, expected: Any) -> bool:
    """Everything in ``expected`` is in ``actual``, like ``toMatchObject``."""
    if isinstance(expected, dict):
        return isinstance(actual, dict) and all(
            key in actual and _subset(actual[key], value) for key, value in expected.items()
        )
    if isinstance(expected, list):
        return (
            isinstance(actual, list)
            and len(actual) == len(expected)
            and all(_subset(a, e) for a, e in zip(actual, expected, strict=True))
        )
    return _strict_equal(actual, expected)


def _matches(actual: Any, expected: Any) -> bool:
    """An object ``expect`` is a partial match. Any other ``expect`` is a strict equal."""
    if isinstance(expected, dict):
        return _subset(actual, expected)
    return _strict_equal(actual, expected)


def _data_case[D: Driver](
    kind: str,
    file_case: dict[str, Any],
    cases_file: Path,
    data: Callable[[D, Any], Awaitable[Any]] | None,
) -> ContractCase[D]:
    name = file_case["name"]

    async def run(driver: D) -> None:
        if data is None or "input" not in file_case or "expect" not in file_case:
            raise LaunchwrightError(
                "kernel.contract.missing",
                f"the {kind} case '{name}' has no code and no data. Add code to the suite, "
                "or add input and expect to the cases file and pass data.",
                context={"kind": kind, "case": name, "file": str(cases_file)},
            )
        actual = await data(driver, file_case["input"])
        if not _matches(actual, file_case["expect"]):
            raise AssertionError(
                f"the {kind} case '{name}' expected {file_case['expect']!r}, got {actual!r}"
            )

    return ContractCase(name, run)


def define_contract[D: Driver](
    kind: str,
    spec_version: str,
    cases: list[ContractCase[D]],
    *,
    cases_file: Path | None = None,
    data: Callable[[D, Any], Awaitable[Any]] | None = None,
) -> ContractSuite[D]:
    """Define the suite of a driver kind. Case names must be unique.

    With ``cases_file``, each case in code names a case in the file, and the suite lists the
    cases in file order. A file case without code runs through ``data`` when it has ``input``
    and ``expect``, and fails with ``kernel.contract.missing`` otherwise. So a suite of data
    cases only passes no code case. Without ``cases_file``, the suite needs one code case.
    """
    names = [case.name for case in cases]
    if (not names and cases_file is None) or len(set(names)) != len(names):
        raise LaunchwrightError(
            "kernel.contract.invalid",
            f"the {kind} contract needs at least one case and unique case names",
            context={"kind": kind, "cases": names},
        )
    if cases_file is None:
        return ContractSuite(kind, spec_version, tuple(cases))
    file_cases = _read_cases_file(cases_file, kind, spec_version)
    in_file = {c["name"] for c in file_cases}
    for name in names:
        if name not in in_file:
            raise LaunchwrightError(
                "kernel.contract.case",
                f"the {kind} contract has the case '{name}', "
                f"which the cases file {cases_file} lacks. Add it to the file.",
                context={"kind": kind, "case": name, "file": str(cases_file)},
            )
    by_name = {case.name: case for case in cases}
    merged = [
        by_name[c["name"]] if c["name"] in by_name else _data_case(kind, c, cases_file, data)
        for c in file_cases
    ]
    return ContractSuite(kind, spec_version, tuple(merged))


async def _wait(result: Awaitable[Any]) -> None:
    await result


def _check_spec_version[D: Driver](suite: ContractSuite[D], driver: D) -> None:
    if driver.spec_version != suite.spec_version:
        raise LaunchwrightError(
            "kernel.contract.spec_version",
            f"driver '{driver.name}' implements {suite.kind} spec {driver.spec_version}, "
            f"the suite checks spec {suite.spec_version}",
            context={"kind": suite.kind, "driver": driver.name},
        )


def contract_tests[D: Driver](
    suite: ContractSuite[D], make: Callable[[], D]
) -> Callable[[ContractCase[D]], None]:
    """Return a pytest test function, parametrised with one test per case.

    Assign it to a ``test_*`` name in a test module: ``test_fake = contract_tests(SUITE, make)``.
    The first case checks the driver's ``spec_version``. Each case gets a new driver from ``make``.
    An async case runs in its own event loop.
    """
    import pytest

    spec_case: ContractCase[D] = ContractCase(
        f"driver spec_version is {suite.spec_version}",
        lambda driver: _check_spec_version(suite, driver),
    )
    cases = [spec_case, *suite.cases]

    @pytest.mark.parametrize("case", cases, ids=[case.name for case in cases])
    def test_contract(case: ContractCase[D]) -> None:
        result = case.run(make())
        if inspect.isawaitable(result):
            asyncio.run(_wait(result))

    return test_contract
