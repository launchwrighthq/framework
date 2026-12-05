"""The version of this distribution, read from its metadata at import time."""

from importlib.metadata import PackageNotFoundError, version

from launchwright.kernel import LaunchwrightError

DISTRIBUTION = "launchwright-observe"

try:
    PACKAGE_VERSION = version(DISTRIBUTION)
    """The version of ``launchwright-observe``. Every framework package has the same version."""
except PackageNotFoundError as e:
    raise LaunchwrightError(
        "observe.package",
        f"the distribution {DISTRIBUTION} is not installed, so its version is unknown",
        context={"distribution": DISTRIBUTION},
    ) from e
