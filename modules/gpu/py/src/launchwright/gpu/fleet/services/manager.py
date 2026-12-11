"""The manager of the ``GpuProvider`` kind. Its kind is its config path, ``gpu.fleet``."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any, ClassVar

import httpx
from launchwright.gpu_image import DockerClient
from launchwright.kernel import DriverFactory, Manager

from ...settings import FleetSettings, JoinSettings
from ..drivers.gpu_provider.contract import GpuProvider, PullCredentials
from ..drivers.gpu_provider.fake import FakeGpuProvider
from ..drivers.gpu_provider.local_docker import LocalDockerGpuProvider
from ..drivers.gpu_provider.runpod import RunpodGpuProvider
from ..drivers.gpu_provider.runpod_serverless import RunpodServerlessGpuProvider
from ..drivers.gpu_provider.vast import VastGpuProvider
from ..drivers.host_join.contract import HostJoin
from ..drivers.host_join.fake import FakeHostJoin
from ..drivers.host_join.none import NoneHostJoin
from ..drivers.host_join.tailscale import TailscaleHostJoin


class GpuFleetManager(Manager[GpuProvider]):
    """Drivers ``runpod``, ``runpod-serverless``, ``vast``, ``local-docker`` and ``fake``.

    ``transport`` replaces the HTTP transport of the HTTP drivers (tests pass a recorded one).
    ``docker`` replaces the ``gpu-image`` docker driver of ``local-docker``. ``credentials`` gives
    ``vast`` and ``runpod`` a registry pull credential per machine.
    """

    kind: ClassVar[str] = "gpu.fleet"
    drivers: ClassVar[dict[str, DriverFactory[Any]]] = {
        "runpod": RunpodGpuProvider,
        "runpod-serverless": RunpodServerlessGpuProvider,
        "vast": VastGpuProvider,
        "local-docker": LocalDockerGpuProvider,
        "fake": FakeGpuProvider,
    }

    def __init__(
        self,
        config: FleetSettings | Mapping[str, Any],
        *,
        transport: httpx.BaseTransport | None = None,
        docker: DockerClient | None = None,
        credentials: PullCredentials | None = None,
    ) -> None:
        settings = (
            config if isinstance(config, FleetSettings) else FleetSettings.model_validate(config)
        )
        super().__init__(settings)
        self.settings = settings
        if transport is not None:
            self.extend(
                "runpod",
                lambda cfg: RunpodGpuProvider(cfg, transport=transport, credentials=credentials),
            )
            self.extend(
                "runpod-serverless",
                lambda cfg: RunpodServerlessGpuProvider(cfg, transport=transport),
            )
            self.extend(
                "vast",
                lambda cfg: VastGpuProvider(cfg, transport=transport, credentials=credentials),
            )
        elif credentials is not None:
            self.extend("vast", lambda cfg: VastGpuProvider(cfg, credentials=credentials))
            self.extend("runpod", lambda cfg: RunpodGpuProvider(cfg, credentials=credentials))
        if docker is not None:
            self.extend("local-docker", lambda cfg: LocalDockerGpuProvider(cfg, docker=docker))


class HostJoinManager(Manager[HostJoin]):
    """Drivers ``none``, ``tailscale`` and ``fake``. Its kind is its config path.

    ``platform`` is the platform name of this process (``linux``, ``darwin`` or ``win32``): the
    caller reads it once. ``transport`` replaces the HTTP transport of ``tailscale``.
    """

    kind: ClassVar[str] = "gpu.fleet.join"
    drivers: ClassVar[dict[str, DriverFactory[Any]]] = {
        "none": NoneHostJoin,
        "tailscale": TailscaleHostJoin,
        "fake": FakeHostJoin,
    }

    def __init__(
        self,
        config: JoinSettings | Mapping[str, Any],
        *,
        platform: str,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        super().__init__(
            config if isinstance(config, JoinSettings) else JoinSettings.model_validate(config)
        )
        self.extend(
            "tailscale",
            lambda cfg: TailscaleHostJoin(cfg, platform=platform, transport=transport),
        )
