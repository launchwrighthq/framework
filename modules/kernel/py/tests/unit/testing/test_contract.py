from typing import Any

import pytest
from launchwright.kernel import BaseDriver, LaunchwrightError
from launchwright.kernel.testing import ContractCase, contract_tests, define_contract


class Echo(BaseDriver):
    def __init__(self, spec_version: str = "1", broken: bool = False) -> None:
        super().__init__("toy", spec_version, ["echo"])
        self.broken = broken

    def echo(self, text: str) -> str:
        return "" if self.broken else text

    async def aecho(self, text: str) -> str:
        return self.echo(text)


def echoes(driver: Echo) -> None:
    assert driver.echo("hi") == "hi"


async def echoes_async(driver: Echo) -> None:
    assert await driver.aecho("hi") == "hi"


SUITE = define_contract(
    "echo",
    "1",
    [ContractCase("echoes", echoes), ContractCase("echoes async", echoes_async)],
)

# The kernel's own suite runs here the way a driver package runs its suite.
test_toy_driver_contract = contract_tests(SUITE, Echo)


def test_suite_keeps_kind_version_and_cases() -> None:
    assert SUITE.kind == "echo"
    assert SUITE.spec_version == "1"
    assert [c.name for c in SUITE.cases] == ["echoes", "echoes async"]


def test_contract_test_is_parametrised_over_cases() -> None:
    marks = test_toy_driver_contract.pytestmark  # type: ignore[attr-defined]
    [mark] = [m for m in marks if m.name == "parametrize"]
    assert [c.name for c in mark.args[1]] == [
        "driver spec_version is 1",
        "echoes",
        "echoes async",
    ]


@pytest.mark.parametrize("index", [0, 1])
def test_failing_driver_fails_each_case(index: int) -> None:
    run = contract_tests(SUITE, lambda: Echo(broken=True))
    with pytest.raises(AssertionError):
        run(SUITE.cases[index])


def test_spec_version_mismatch_fails() -> None:
    run = contract_tests(SUITE, lambda: Echo(spec_version="2"))
    [mark] = [m for m in run.pytestmark if m.name == "parametrize"]  # type: ignore[attr-defined]
    spec_case = mark.args[1][0]
    with pytest.raises(LaunchwrightError) as info:
        run(spec_case)
    assert info.value.code == "kernel.contract.spec_version"


@pytest.mark.parametrize(
    "cases",
    [[], [ContractCase("same", echoes), ContractCase("same", echoes)]],
)
def test_define_contract_rejects_empty_or_duplicate_cases(cases: list[Any]) -> None:
    with pytest.raises(LaunchwrightError) as info:
        define_contract("echo", "1", cases)
    assert info.value.code == "kernel.contract.invalid"
