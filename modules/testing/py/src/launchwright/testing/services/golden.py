"""Golden files under ``fixtures/golden/`` at the module root."""

from __future__ import annotations

import difflib
import json
import os
from pathlib import Path

from launchwright.kernel import LaunchwrightError
from launchwright.testing.services.guards import current_test, fixture_path, paused


def _text(value: object) -> str:
    if isinstance(value, str):
        return value
    return json.dumps(value, indent=2, ensure_ascii=False) + "\n"


def check_golden(file: Path, value: object, *, test_file: str, update: bool, ci: bool) -> None:
    """Compare ``value`` with ``file``. With ``update``, write ``file`` instead."""
    text = _text(value)
    command = f"lw test {test_file} --update-golden"
    if update:
        if ci:
            raise LaunchwrightError(
                "testing.env",
                "LW_TEST_UPDATE_GOLDEN is set while CI is true. "
                "Update golden files on a dev machine and commit them.",
            )
        if not file.is_file() or file.read_text() != text:
            with paused():
                file.parent.mkdir(parents=True, exist_ok=True)
                file.write_text(text)
        return
    if not file.is_file():
        raise AssertionError(f"Golden file {file} does not exist. Run {command} to write it.")
    expected = file.read_text()
    if expected != text:
        diff = "".join(
            difflib.unified_diff(
                expected.splitlines(keepends=True),
                text.splitlines(keepends=True),
                str(file),
                "value",
            )
        )
        raise AssertionError(
            f"Golden file {file} differs from the value:\n{diff}\n"
            f"Run {command} to accept the value."
        )


def assert_golden(name: str, value: str | object) -> None:
    """Compare ``value`` with ``fixtures/golden/<name>``. ``LW_TEST_UPDATE_GOLDEN=1`` writes it."""
    test = current_test()
    ci = os.environ.get("CI", "").lower() not in ("", "0", "false")
    check_golden(
        fixture_path(Path("fixtures") / "golden" / name),
        value,
        test_file=str(test) if test else "<test file>",
        update=os.environ.get("LW_TEST_UPDATE_GOLDEN") == "1",
        ci=ci,
    )
