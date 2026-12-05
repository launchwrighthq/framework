"""Run a large table of cases in one test and report every failing row."""

from __future__ import annotations

import inspect
from collections.abc import Callable, Iterable

from launchwright.kernel import message_of


def sweep[C](cases: Iterable[C], fn: Callable[[C], object]) -> None:
    """Call ``fn`` for every case. Raise one ``AssertionError`` that lists every failing row."""
    rows = list(cases)
    failures: list[str] = []
    first: Exception | None = None
    for index, case in enumerate(rows):
        try:
            result = fn(case)
        except Exception as error:  # noqa: BLE001 - every failing row goes in one AssertionError
            first = first or error
            detail = message_of(error).replace("\n", "\n    ")
            failures.append(f"row {index}: {case!r}: {detail}")
            continue
        if inspect.isawaitable(result):
            raise TypeError("sweep takes a sync function; the function returned an awaitable")
    if failures:
        raise AssertionError(
            f"{len(failures)} of {len(rows)} rows failed:\n" + "\n".join(failures)
        ) from first
