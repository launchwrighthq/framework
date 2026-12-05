from pathlib import Path
from typing import Any

import pytest
from launchwright.kernel import BaseDriver, LaunchwrightError
from launchwright.kernel.testing import ContractCase, contract_tests, define_contract

CASES = Path(__file__).parents[4] / "fixtures" / "contract-file" / "cases.json"


EXPECT_CASES = Path(__file__).parents[4] / "fixtures" / "contract-file" / "expect.json"


class Toy(BaseDriver):
    def __init__(self) -> None:
        super().__init__("toy", "1", [])


def noop(driver: Toy) -> None:
    return None


ECHO = ContractCase("echoes the input", noop)


def case_named(suite: Any, name: str) -> ContractCase[Toy]:
    [found] = [c for c in suite.cases if c.name == name]
    return found  # type: ignore[no-any-return]


def test_refuses_a_code_case_that_the_cases_file_lacks() -> None:
    with pytest.raises(LaunchwrightError) as info:
        define_contract("toy", "1", [ContractCase("x", noop)], cases_file=CASES)
    assert info.value.code == "kernel.contract.case"
    assert "'x'" in info.value.message
    assert str(CASES) in info.value.message


def test_refuses_a_cases_file_of_another_kind_or_spec_version() -> None:
    for kind, version in [("other", "1"), ("toy", "2")]:
        with pytest.raises(LaunchwrightError) as info:
            define_contract(kind, version, [ECHO], cases_file=CASES)
        assert info.value.code == "kernel.contract.invalid"


def test_lists_the_cases_in_file_order() -> None:
    suite = define_contract("toy", "1", [ECHO], cases_file=CASES)
    assert [c.name for c in suite.cases] == [
        "echoes the input",
        "wraps the input",
        "has no code and no data",
    ]


@pytest.mark.parametrize(("result", "passes"), [({"b": 2, "c": 3}, True), ({"b": 1}, False)])
def test_runs_a_data_case_through_the_data_function(result: dict[str, int], passes: bool) -> None:
    seen: list[Any] = []

    async def data(driver: Toy, payload: Any) -> Any:
        seen.append(payload)
        return result

    suite = define_contract("toy", "1", [ECHO], cases_file=CASES, data=data)
    run = contract_tests(suite, Toy)
    case = case_named(suite, "wraps the input")
    if passes:
        run(case)
    else:
        with pytest.raises(AssertionError):
            run(case)
    assert seen == [{"a": 1}]


STRICT_ROWS: list[tuple[str, Any, list[Any]]] = [
    ("returns a number", 5, [6, "5", True, None]),
    ("returns null", None, [0, {}, "", False]),
    ("returns an array", [1, {"a": 2}], [[1], [1, {"a": 2, "b": 3}], {"0": 1}]),
    ("returns true", True, [1, "true", None]),
]


def run_data_case(target: str, value: Any) -> None:
    async def data(driver: Toy, payload: Any) -> Any:
        return value

    code_name = "returns null" if target == "returns a number" else "returns a number"
    suite = define_contract(
        "toy", "1", [ContractCase(code_name, noop)], cases_file=EXPECT_CASES, data=data
    )
    contract_tests(suite, Toy)(case_named(suite, target))


@pytest.mark.parametrize(("target", "passing", "failing"), STRICT_ROWS)
def test_compares_a_non_object_expect_with_strict_equality(
    target: str, passing: Any, failing: list[Any]
) -> None:
    run_data_case(target, passing)
    for value in failing:
        with pytest.raises(AssertionError, match=target):
            run_data_case(target, value)


def test_runs_a_suite_of_data_cases_with_no_code_case() -> None:
    async def data(driver: Toy, payload: Any) -> Any:
        return {1: 5, 2: None, 3: [1, {"a": 2}], 4: True}[payload]

    suite = define_contract("toy", "1", [], cases_file=EXPECT_CASES, data=data)
    run = contract_tests(suite, Toy)
    for case in suite.cases:
        run(case)
    assert [c.name for c in suite.cases] == [
        "returns a number",
        "returns null",
        "returns an array",
        "returns true",
    ]


def test_refuses_a_suite_with_no_case_and_no_cases_file() -> None:
    with pytest.raises(LaunchwrightError) as info:
        define_contract("toy", "1", [])
    assert info.value.code == "kernel.contract.invalid"


def test_fails_a_file_case_that_has_neither_code_nor_data() -> None:
    suite = define_contract("toy", "1", [ECHO], cases_file=CASES)
    with pytest.raises(LaunchwrightError) as info:
        contract_tests(suite, Toy)(case_named(suite, "has no code and no data"))
    assert info.value.code == "kernel.contract.missing"


def test_checks_spec_version_as_the_first_case() -> None:
    suite = define_contract("toy", "1", [ECHO], cases_file=CASES)
    run = contract_tests(suite, Toy)
    [mark] = [m for m in run.pytestmark if m.name == "parametrize"]  # type: ignore[attr-defined]
    assert mark.args[1][0].name == "driver spec_version is 1"
    assert [c.name for c in mark.args[1][1:]] == [c.name for c in suite.cases]
