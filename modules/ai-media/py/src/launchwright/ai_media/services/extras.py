"""Import of an optional package that a local model driver needs on its first call."""

from __future__ import annotations

from typing import Any

from launchwright.kernel import LaunchwrightError, optional_import


def import_extra(driver: str, package: str, install: str, extra: str | None = None) -> Any:
    """The module ``package``. Raise ``ai-media.extra.missing`` that names ``install`` when it or a
    parent package is not installed. ``extra`` names the pip extra in the error context."""
    module = optional_import(package)
    if module is None:
        context = {"package": package} if extra is None else {"extra": extra, "package": package}
        raise LaunchwrightError(
            "ai-media.extra.missing", f"The {driver} driver needs: {install}", context=context
        )
    return module
