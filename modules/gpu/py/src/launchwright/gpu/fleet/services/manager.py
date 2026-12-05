"""The manager of the ``GpuProvider`` kind. Its kind is its config path, ``gpu.fleet``."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any, ClassVar

import httpx
from launchwright.gpu_image import DockerClient
from launchwright.kernel import DriverFactory, Manager

from ...settings import FleetSettings
from ..drivers.gpu_provider.contract import GpuProvider, PullCredentials
from ..drivers.gpu_provider.fake import FakeGpuProvider
from ..drivers.gpu_provider.local_docker import LocalDockerGpuProvider
from ..drivers.gpu_provider.runpod import RunpodGpuProvider
from ..drivers.gpu_provider.runpod_serverless import RunpodServerlessGpuProvider
from ..drivers.gpu_provider.vast import VastGpuProvider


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
