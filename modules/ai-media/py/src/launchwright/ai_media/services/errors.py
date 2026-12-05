"""The errors that more than one driver kind of ai-media raises."""

from __future__ import annotations

from pathlib import Path

from launchwright.kernel import LaunchwrightError


def capability_missing(kind: str, driver: str, capability: str) -> LaunchwrightError:
    """The error ``ai-media.capability.missing``."""
    return LaunchwrightError(
        "ai-media.capability.missing",
        f"{kind} driver '{driver}' lacks the capability '{capability}'",
        context={"kind": kind, "driver": driver, "capability": capability},
    )


def input_not_found(path: str | Path) -> LaunchwrightError:
    """The error ``ai-media.input.not_found``."""
    return LaunchwrightError(
        "ai-media.input.not_found",
        f"No input file '{path}'",
        context={"path": str(path)},
    )


def input_empty(kind: str, what: str) -> LaunchwrightError:
    """The error ``ai-media.input.empty``: an empty text, prompt or byte body."""
    return LaunchwrightError(
        "ai-media.input.empty",
        f"{kind} needs a non-empty {what}",
        context={"kind": kind, "input": what},
    )


def output_invalid(kind: str, driver: str, reason: str) -> LaunchwrightError:
    """The error ``ai-media.output.invalid``: a model or a service gave an unusable result."""
    return LaunchwrightError(
        "ai-media.output.invalid",
        f"{kind} driver '{driver}' gave an unusable result: {reason}",
        context={"kind": kind, "driver": driver},
    )
