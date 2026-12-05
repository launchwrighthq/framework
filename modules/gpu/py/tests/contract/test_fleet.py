"""The GpuProvider contract on every driver. The HTTP drivers answer from recorded fixtures."""

from __future__ import annotations

import pytest
import respx
from launchwright.gpu.fleet import (
    FakeGpuProvider,
    LocalDockerGpuProvider,
    RunpodGpuProvider,
    RunpodServerlessGpuProvider,
    VastGpuProvider,
)
from launchwright.gpu.testing import GPU_PROVIDER_CONTRACT
from launchwright.gpu_image import FakeDockerClient
from launchwright.kernel.testing import contract_tests

from ..support.routes import Recorded


@pytest.fixture(autouse=True)
def _http(recorded: Recorded) -> respx.MockRouter:
    recorded("runpod.json")
    recorded("vast.json")
    return recorded("runpod-serverless.json")


def make_local_docker() -> LocalDockerGpuProvider:
    return LocalDockerGpuProvider(
        {"hosts": [{"name": "box1", "vramGb": 80, "gpus": "device=0", "gpuName": "A100 80GB"}]},
        docker=FakeDockerClient(),
    )


def make_local_docker_on_the_host_network() -> LocalDockerGpuProvider:
    return LocalDockerGpuProvider(
        {"hosts": [{"name": "box1", "vramGb": 80, "network": "host"}]},
        docker=FakeDockerClient(),
    )


test_fake = contract_tests(GPU_PROVIDER_CONTRACT, FakeGpuProvider)
test_runpod = contract_tests(
    GPU_PROVIDER_CONTRACT, lambda: RunpodGpuProvider({"apiKey": "rp-test-not-a-key"})
)
test_runpod_serverless = contract_tests(
    GPU_PROVIDER_CONTRACT,
    lambda: RunpodServerlessGpuProvider({"apiKey": "rp-test-not-a-key"}),
)
test_vast = contract_tests(
    GPU_PROVIDER_CONTRACT, lambda: VastGpuProvider({"apiKey": "vast-test-not-a-key"})
)
test_local_docker = contract_tests(GPU_PROVIDER_CONTRACT, make_local_docker)
test_local_docker_host_network = contract_tests(
    GPU_PROVIDER_CONTRACT, make_local_docker_on_the_host_network
)
