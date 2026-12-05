"""The app and process of a settings load, read from ``contracts/apps.json``.

``lw apps contract`` writes the file from the ``apps`` section of the project config.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from launchwright.env.services.sections import EnvRef
from launchwright.kernel import LaunchwrightError

APPS_FILE = Path("contracts") / "apps.json"
TARGET = re.compile(r"([a-z][a-z0-9_-]*)(?:\.([a-z][a-z0-9_-]*))?")


@dataclass(frozen=True)
class AppTarget:
    """One process of one app, and the modules of every app of the project."""

    app: str
    process: str
    modules: tuple[str, ...]
    project_modules: frozenset[str]

    @property
    def names(self) -> tuple[str, str]:
        """The names that an env.toml ``apps`` list uses for this process."""
        return (self.app, f"{self.app}.{self.process}")


def _contract(root: Path) -> dict[str, Any]:
    path = root / APPS_FILE
    try:
        document = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError as error:
        raise LaunchwrightError(
            "env.apps.missing",
            f"{path} is missing: run lw apps contract to write it",
            context={"file": str(path)},
        ) from error
    except (OSError, ValueError) as error:
        raise LaunchwrightError(
            "env.apps.invalid", f"cannot read {path} as JSON", context={"file": str(path)}
        ) from error
    if not isinstance(document, dict) or not isinstance(document.get("apps"), dict):
        raise LaunchwrightError(
            "env.apps.invalid", f"{path}: 'apps' must be an object", context={"file": str(path)}
        )
    return document


def _env_refs(value: Any) -> Any:
    if isinstance(value, dict):
        key = value.get("$env")
        if len(value) == 1 and isinstance(key, str):
            return EnvRef(key)
        return {k: _env_refs(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_env_refs(v) for v in value]
    return value


def contract_sections(root: Path) -> dict[str, Any]:
    """The module sections of ``contracts/apps.json`` (key ``sections``), or none.

    A value ``{"$env": "KEY"}`` becomes ``EnvRef("KEY")``. Raises ``env.apps.invalid`` when
    ``sections`` is not an object.
    """
    path = root / APPS_FILE
    sections = _contract(root).get("sections", {})
    if not isinstance(sections, dict):
        raise LaunchwrightError(
            "env.apps.invalid",
            f"{path}: 'sections' must be an object",
            context={"file": str(path)},
        )
    return {name: _env_refs(section) for name, section in sections.items()}


def contract_environments(root: Path) -> dict[str, dict[str, Any]]:
    """The partial sections of each environment of ``contracts/apps.json`` (key ``environments``).

    A value ``{"$env": "KEY"}`` becomes ``EnvRef("KEY")``. Raises ``env.apps.invalid`` when
    ``environments`` is not an object of environments, each an object of section objects.
    """
    path = root / APPS_FILE
    environments = _contract(root).get("environments", {})
    valid = isinstance(environments, dict) and all(
        isinstance(overlay, dict) and all(isinstance(s, dict) for s in overlay.values())
        for overlay in environments.values()
    )
    if not valid:
        raise LaunchwrightError(
            "env.apps.invalid",
            f"{path}: 'environments' must map each environment to an object of sections",
            context={"file": str(path)},
        )
    return {
        env: {name: _env_refs(section) for name, section in overlay.items()}
        for env, overlay in environments.items()
    }


def _modules(path: Path, name: str, entry: object) -> tuple[str, ...]:
    modules = entry.get("modules", []) if isinstance(entry, dict) else None
    if not isinstance(modules, list) or not all(isinstance(m, str) for m in modules):
        raise LaunchwrightError(
            "env.apps.invalid",
            f"{path}: app {name}: 'modules' must be a list of module names",
            context={"file": str(path), "app": name},
        )
    return tuple(modules)


def _process_modules(
    path: Path, app: str, modules: tuple[str, ...], entry: object
) -> tuple[str, ...]:
    """The modules of a process entry: its own ``modules``, a part of the app's, else the app's."""
    if not isinstance(entry, dict) or "modules" not in entry:
        return modules
    own = _modules(path, app, entry)
    extra = sorted(set(own) - set(modules))
    if extra:
        raise LaunchwrightError(
            "env.apps.invalid",
            f"{path}: a process of app {app} lists {', '.join(extra)}, which the app does not",
            context={"file": str(path), "app": app, "modules": extra},
        )
    return own


def resolve_target(root: Path, app_or_process: str) -> AppTarget:
    """The app and process that ``app_or_process`` names: ``<app>`` or ``<app>.<process>``.

    A bare app name selects the process named after the app and the modules of the app, as
    ``make_sync_container`` does. A named process with ``modules`` gets only those. Raises
    ``env.apps.unknown`` for a name that ``contracts/apps.json`` does not list, and
    ``env.apps.invalid`` for a process module that its app does not list.
    """
    match = TARGET.fullmatch(app_or_process)
    if match is None:
        raise LaunchwrightError(
            "env.apps.unknown",
            f"'{app_or_process}' is not <app> or <app>.<process>",
            context={"target": app_or_process},
        )
    app, process = match[1], match[2] or match[1]
    path = root / APPS_FILE
    apps = _contract(root)["apps"]
    if app not in apps:
        raise LaunchwrightError(
            "env.apps.unknown",
            f"{path} lists no app '{app}'",
            context={"file": str(path), "app": app, "known": sorted(apps)},
        )
    processes = apps[app].get("processes") if isinstance(apps[app], dict) else None
    if match[2] is not None and isinstance(processes, dict) and process not in processes:
        raise LaunchwrightError(
            "env.apps.unknown",
            f"{path}: app {app} lists no process '{process}'",
            context={"file": str(path), "app": app, "known": sorted(processes)},
        )
    every = frozenset(m for name, entry in apps.items() for m in _modules(path, name, entry))
    modules = _modules(path, app, apps[app])
    named = match[2] is not None
    entry = processes.get(process) if named and isinstance(processes, dict) else None
    return AppTarget(app, process, _process_modules(path, app, modules, entry), every)
