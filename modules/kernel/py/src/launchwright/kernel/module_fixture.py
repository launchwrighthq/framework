"""The fixture files that a module package reads at run time, in a wheel and in the framework repo.

TS twin: ``services/module-fixture.mts``.
"""

from __future__ import annotations

import importlib.util
from pathlib import Path

from .errors import LaunchwrightError


def module_fixture(package: str, relative: str) -> Path:
    """The path of ``fixtures/<relative>`` of the module whose Python package is ``package``.

    A wheel holds the file under ``<package>/fixtures/`` (a hatch ``force-include`` of the
    pyproject). A checkout or a link install holds it at ``modules/<module>/fixtures/``, four
    folders above the package. When neither holds the file, the wheel path comes back, so a read
    error names where the file belongs.
    """
    try:
        spec = importlib.util.find_spec(package)
    except ModuleNotFoundError as error:
        raise _not_installed(package) from error
    if spec is None or spec.origin is None:
        raise _not_installed(package)
    folder = Path(spec.origin).parent
    packaged = folder / "fixtures" / relative
    repo = folder.parents[3] / "fixtures" / relative
    return repo if not packaged.exists() and repo.exists() else packaged


def _not_installed(package: str) -> LaunchwrightError:
    return LaunchwrightError(
        "kernel.fixture.package",
        f"the package {package} is not installed, so its fixtures/ folder is unknown",
        context={"package": package},
    )
