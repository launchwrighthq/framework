"""The environment and the live settings of the fleet, as the container settings give them."""

from __future__ import annotations

import importlib.util
import logging
import re
import socket
from collections.abc import Mapping
from typing import Any

from launchwright.kernel import BootError, Settings, environment_of
from sqlalchemy.ext.asyncio import AsyncEngine

from ..settings import FleetSettings, GpuSettings
from .errors import ENVIRONMENT_MISMATCH, ENVIRONMENT_MISSING
from .live import ConfigLive, LiveSource, gpu_registry

CONFIG = "config"
CONFIG_MODULE = "launchwright.config"
NAME = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$")

log = logging.getLogger("launchwright.gpu.live")


def fleet_environment(gpu: GpuSettings, settings: Settings) -> str | None:
    """``gpu.fleet.environment``, else the environment of the run when it is a valid name."""
    if gpu.fleet.environment is not None:
        return gpu.fleet.environment
    run = environment_of(settings.env_file)
    return run if run is not None and NAME.match(run) else None


def named_fleet(gpu: GpuSettings, settings: Settings) -> FleetSettings:
    """The fleet settings with the environment of the run, which each host label carries."""
    return gpu.fleet.model_copy(update={"environment": fleet_environment(gpu, settings)})


def check_environment(gpu: GpuSettings, settings: Settings, *, rents: bool) -> None:
    """Refuse a fleet in a shared database that has no name. ``rents``: the plan has pools."""
    if gpu.store != "sql" or not rents or fleet_environment(gpu, settings) is not None:
        return
    raise BootError(
        ENVIRONMENT_MISSING,
        "gpu.fleet.environment is not set, and the environment of the run is no valid name; "
        "a fleet needs a name, so it never touches the machines of another environment",
        key="gpu.fleet.environment",
    )


def live_on(gpu: GpuSettings, settings: Settings) -> bool:
    """True when the fleet reads the live settings. Without ``gpu.live``, a ``config`` section and
    the installed package turn them on."""
    has_section = bool(settings.get(CONFIG))
    if gpu.live is False or (gpu.live is None and not has_section) or gpu.store != "sql":
        return False
    if importlib.util.find_spec(CONFIG_MODULE) is not None and has_section:
        return True
    if gpu.live is None:
        log.warning(
            "gpu.live.off: launchwright-config is not installed, so no live gpu setting applies"
        )
        return False
    raise BootError(
        "gpu.live.config",
        "gpu.live is true and needs a config section and the extra launchwright-gpu[config]",
        key="gpu.live",
    )


def check_live(gpu: GpuSettings, settings: Settings) -> None:
    """Refuse live settings that the fleet would read for another environment."""
    if not live_on(gpu, settings):
        return
    section: Mapping[str, Any] = settings.get(CONFIG) or {}
    named, own = section.get("environment"), fleet_environment(gpu, settings)
    if named is not None and own is not None and named != own:
        raise BootError(
            ENVIRONMENT_MISMATCH,
            f"config.environment is {named} and the fleet is in environment {own}",
            key="gpu.fleet.environment",
            context={"config": named, "fleet": own},
        )
    run = environment_of(settings.env_file)
    if named is None and own is not None and run != own:
        # No refusal: a development fleet has a name per workstation.
        log.warning(
            "gpu.environment.mismatch: the console saves values for another environment; set "
            "config.environment to the name of the fleet",
            extra={"run": run, "fleet": own},
        )


def config_live(engine: AsyncEngine, settings: Settings, environment: str) -> LiveSource:
    """The saved ``gpu.*`` values of ``environment``, with the tables of the ``config`` section."""
    from launchwright.config import ConfigReader
    from launchwright.config.settings import ConfigSettings

    section = settings.section(CONFIG, ConfigSettings)
    reader = ConfigReader(
        engine,
        gpu_registry(),
        machine_id=section.machine_id or socket.gethostname(),
        environment=environment,
        table=section.table,
        audit_table=section.audit_table,
        channel=section.channel,
        scopes=section.scopes,
        precedence=section.precedence,
    )
    return ConfigLive(reader, environment)
