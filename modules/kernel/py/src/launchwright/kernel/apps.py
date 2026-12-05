"""The apps of a project, from ``contracts/apps.json`` that ``lw apps contract`` writes."""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator

from .errors import LaunchwrightError

APPS_FILE = Path("contracts") / "apps.json"


def _named(entries: Any) -> Any:
    """Copy each key of a mapping into its entry as ``name``."""
    if not isinstance(entries, dict):
        return entries
    return {
        key: {**value, "name": key} if isinstance(value, dict) else value
        for key, value in entries.items()
    }


class AppProcess(BaseModel):
    """One command of an app. ``port`` asks the dev port registry for a port. ``count`` is the
    number of copies of the process. ``modules``, when set, is the part of the app's modules
    that this process starts."""

    model_config = ConfigDict(frozen=True, extra="ignore")

    name: str
    command: str
    port: bool = False
    lanes: tuple[str, ...] = ()
    count: int = Field(default=1, ge=1)
    modules: tuple[str, ...] | None = None


class App(BaseModel):
    """One app: its runtime, its folder, the modules it starts and its processes."""

    model_config = ConfigDict(frozen=True, extra="ignore")

    name: str
    runtime: Literal["node", "python", "web"]
    path: str
    modules: tuple[str, ...] = ()
    processes: dict[str, AppProcess] = {}

    @model_validator(mode="before")
    @classmethod
    def _name_processes(cls, data: Any) -> Any:
        if isinstance(data, dict) and "processes" in data:
            return {**data, "processes": _named(data["processes"])}
        return data

    @model_validator(mode="after")
    def _process_modules_in_app(self) -> App:
        for process in self.processes.values():
            extra = sorted(set(process.modules or ()) - set(self.modules))
            if extra:
                raise ValueError(
                    f"apps.{self.name}.processes.{process.name}.modules names {', '.join(extra)},"
                    f" which apps.{self.name}.modules does not hold"
                )
        return self

    def modules_of(self, process: AppProcess | None) -> tuple[str, ...]:
        """The modules that ``process`` starts: its own list, else the modules of the app."""
        if process is not None and process.modules is not None:
            return process.modules
        return self.modules


class _AppsFile(BaseModel):
    apps: dict[str, App]

    @model_validator(mode="before")
    @classmethod
    def _name_apps(cls, data: Any) -> Any:
        if isinstance(data, dict) and "apps" in data:
            return {**data, "apps": _named(data["apps"])}
        return data


def load_apps(root: Path) -> dict[str, App]:
    """Read ``<root>/contracts/apps.json``. Raises ``kernel.apps.missing`` when the file is
    absent and ``kernel.apps.invalid`` when it does not parse."""
    path = root / APPS_FILE
    try:
        raw = path.read_text(encoding="utf-8")
    except FileNotFoundError as e:
        raise LaunchwrightError(
            "kernel.apps.missing",
            f"{path} does not exist; run 'lw apps contract' to write it",
            context={"path": str(path)},
        ) from e
    try:
        return _AppsFile.model_validate(json.loads(raw)).apps
    except (json.JSONDecodeError, ValidationError) as e:
        raise LaunchwrightError(
            "kernel.apps.invalid",
            f"{path} is not a valid apps file: {e}",
            context={"path": str(path)},
        ) from e


@dataclass(frozen=True)
class Target:
    """What a container runs: the app, the process and the host name. ``app`` is None for a
    container that was built without an app. The container provides it at APP scope."""

    app: str | None = None
    process: str | None = None
    host: str = ""

    @property
    def name(self) -> str | None:
        """``<app>.<process>``, or ``<app>`` without a process. None without an app."""
        if self.app is None:
            return None
        return f"{self.app}.{self.process}" if self.process else self.app

    @property
    def instance(self) -> str | None:
        """``<name>@<host>``: one value per target and host. None without an app."""
        return f"{self.name}@{self.host}" if self.app is not None else None


def select_app(apps: dict[str, App], name: str) -> tuple[App, AppProcess | None]:
    """The app and process of ``<app>`` or ``<app>.<process>``. Raises ``kernel.apps.unknown``."""
    app_name, _, process_name = name.partition(".")
    app = apps.get(app_name)
    process = app.processes.get(process_name) if app and process_name else None
    if app is None or (process_name and process is None):
        raise LaunchwrightError(
            "kernel.apps.unknown",
            f"the project has no app or process '{name}'",
            context={"name": name, "known": sorted(apps)},
        )
    return app, process
