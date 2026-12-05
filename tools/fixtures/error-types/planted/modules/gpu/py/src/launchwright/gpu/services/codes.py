"""Planted gpu source of the error-types guard: one Python code without the gpu. prefix."""

from launchwright.kernel import LaunchwrightError


def wrong() -> LaunchwrightError:
    return LaunchwrightError(
        "dev.fleet.images",
        "wrong prefix",
    )
