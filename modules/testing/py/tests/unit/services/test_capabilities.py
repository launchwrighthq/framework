"""check_capabilities: one probe per name, the missing and unknown errors, and the PATH probe."""

from collections.abc import Callable, Mapping
from pathlib import Path

from launchwright.testing.services.capabilities import (
    Probe,
    binary_probe,
    check_capabilities,
    fake_probe,
    present_from_env,
)


def counted(reason: str | None, calls: list[str]) -> Probe:
    def probe() -> str | None:
        calls.append("probe")
        return reason

    return probe


def test_probes_each_declared_name_once_and_lists_the_present_names() -> None:
    calls: list[str] = []
    probes = {"nft": counted(None, calls), "ip": fake_probe()}
    found = check_capabilities({"a::t1": ["nft"], "b::t2": ["nft", "ip"]}, probes)
    assert (found.present, found.error) == (("ip", "nft"), None)
    assert calls == ["probe"]


def test_fails_with_the_missing_code_and_names_each_test_that_needs_it() -> None:
    probes = {"nft": fake_probe("no nft on PATH"), "ip": fake_probe()}
    found = check_capabilities({"a::t1": ["nft"], "b::t2": ["nft"], "c::t3": ["ip"]}, probes)
    assert found.error is not None
    assert found.error.code == "testing.capability.missing"
    assert "nft: no nft on PATH (needed by a::t1, b::t2)" in found.error.message
    assert "c::t3" not in found.error.message


def test_fails_with_the_unknown_code_for_a_name_with_no_probe() -> None:
    found = check_capabilities({"a::t1": ["nft", "gpu"]}, {"nft": fake_probe()})
    assert found.error is not None
    assert found.error.code == "testing.capability.unknown"
    assert "gpu (needed by a::t1)" in found.error.message


def test_does_not_probe_a_name_that_lw_test_found_present() -> None:
    calls: list[str] = []
    known = present_from_env({"LW_TEST_CAPABILITIES": "nft, ip"})
    found = check_capabilities({"a::t1": ["nft"]}, {"nft": counted("gone", calls)}, known)
    assert (found.present, found.error, calls) == (("nft",), None, [])


def test_finds_an_executable_on_path_and_names_a_missing_one(
    tmp_path: Path, env: Callable[[Mapping[str, str | None]], None]
) -> None:
    (tmp_path / "nft").write_text("#!/bin/sh\n")
    (tmp_path / "nft").chmod(0o755)
    (tmp_path / "ip").write_text("not executable")
    env({"PATH": str(tmp_path)})
    assert binary_probe("nft")() is None
    assert binary_probe("ip")() == "no ip on PATH"
