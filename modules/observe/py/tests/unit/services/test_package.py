import re

from launchwright.observe.services.package import PACKAGE_VERSION


def test_reports_a_release_version_and_not_the_placeholder_of_the_pyproject() -> None:
    # The pyproject holds 0.0.0 between releases, so the installed metadata of a checkout or a
    # git tag install says 0.0.0. The version module holds the release version.
    assert re.fullmatch(r"\d+\.\d+\.\d+", PACKAGE_VERSION)
    assert PACKAGE_VERSION != "0.0.0"
