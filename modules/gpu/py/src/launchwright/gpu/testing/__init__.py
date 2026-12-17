"""Test helpers of launchwright-gpu: the provider and host join contracts, fake processes, and
a host client on the broker app in process with a fake store behind the presigned URLs.

The fake docker driver of ``local-docker`` is ``launchwright.gpu_image.FakeDockerClient``."""

from .contract import (
    CHEAP,
    ENV,
    GPU_PROVIDER_CONTRACT,
    IMAGE,
    LABEL,
    MISSING,
    PREFIX,
    SHAPE,
)
from .copies import FakeCopyHosts
from .join_contract import HOST_JOIN_CONTRACT
from .processes import (
    FakeBrokerClient,
    FakeProbe,
    FakeProcess,
    FakeProcessTable,
    FakeSpawner,
)
from .storage_urls import BROKER_URL, FakeStorageUrls, broker_client

__all__ = [
    "BROKER_URL",
    "CHEAP",
    "ENV",
    "GPU_PROVIDER_CONTRACT",
    "HOST_JOIN_CONTRACT",
    "IMAGE",
    "LABEL",
    "MISSING",
    "PREFIX",
    "SHAPE",
    "FakeBrokerClient",
    "FakeCopyHosts",
    "FakeProbe",
    "FakeProcess",
    "FakeProcessTable",
    "FakeSpawner",
    "FakeStorageUrls",
    "broker_client",
]
