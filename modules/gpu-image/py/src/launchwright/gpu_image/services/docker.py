"""The docker manager: the ``cli`` and ``fake`` drivers by name."""

from __future__ import annotations

from typing import Any, ClassVar

from launchwright.gpu_image.drivers.docker.cli import CliDockerClient
from launchwright.gpu_image.drivers.docker.contract import DockerClient
from launchwright.gpu_image.drivers.docker.fake import FakeDockerClient
from launchwright.kernel import DriverFactory, Manager


class DockerManager(Manager[DockerClient]):
    """``driver(name)`` gives a docker driver. ``extend`` adds one."""

    kind = "docker"
    drivers: ClassVar[dict[str, DriverFactory[Any]]] = {
        "cli": CliDockerClient,
        "fake": FakeDockerClient,
    }
