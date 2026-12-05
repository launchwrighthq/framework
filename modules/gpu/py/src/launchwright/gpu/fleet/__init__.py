"""Submodule ``fleet``: the ``GpuProvider`` drivers, the env policy and the fleet service."""

from .drivers.gpu_provider.contract import (
    GPU_PROVIDER_SPEC_VERSION,
    LOGS,
    PULL_CREDENTIAL,
    REGISTRY_AUTH,
    SELF_DESTROY,
    SERVERLESS,
    CredentialedProvider,
    EnvPolicy,
    GpuProvider,
    HostKeys,
    Machine,
    MachineState,
    Offer,
    PullCredential,
    PullCredentials,
    Quote,
    RegistryAuth,
    Shape,
    price_minor,
    under_cap,
)
from .drivers.gpu_provider.fake import FakeGpuProvider
from .drivers.gpu_provider.local_docker import LocalDockerGpuProvider, LocalHost
from .drivers.gpu_provider.runpod import RegistryLogin, RunpodGpuProvider
from .drivers.gpu_provider.runpod_serverless import RunpodServerlessGpuProvider
from .drivers.gpu_provider.vast import VastGpuProvider
from .services.env import (
    BROKER_TOKEN,
    BROKER_URL,
    HOST_ID,
    UNTRUSTED_ALLOWLIST,
    HostEnv,
    apply_env_policy,
)
from .services.fleet import Fleet, ShapeQuote
from .services.manager import GpuFleetManager

__all__ = [
    "BROKER_TOKEN",
    "BROKER_URL",
    "GPU_PROVIDER_SPEC_VERSION",
    "HOST_ID",
    "LOGS",
    "PULL_CREDENTIAL",
    "REGISTRY_AUTH",
    "SELF_DESTROY",
    "SERVERLESS",
    "UNTRUSTED_ALLOWLIST",
    "CredentialedProvider",
    "EnvPolicy",
    "FakeGpuProvider",
    "Fleet",
    "GpuFleetManager",
    "GpuProvider",
    "HostEnv",
    "HostKeys",
    "LocalDockerGpuProvider",
    "LocalHost",
    "Machine",
    "MachineState",
    "Offer",
    "PullCredential",
    "PullCredentials",
    "Quote",
    "RegistryAuth",
    "RegistryLogin",
    "RunpodGpuProvider",
    "RunpodServerlessGpuProvider",
    "Shape",
    "ShapeQuote",
    "VastGpuProvider",
    "apply_env_policy",
    "price_minor",
    "under_cap",
]
