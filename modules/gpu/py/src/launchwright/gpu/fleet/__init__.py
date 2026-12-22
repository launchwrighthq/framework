"""Submodule ``fleet``: the ``GpuProvider`` drivers, the ``HostJoin`` drivers, the env policy
and the fleet service."""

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
from .drivers.host_join.contract import HOST_JOIN_SPEC_VERSION, JOIN_FAILED, HostJoin, JoinKey
from .drivers.host_join.fake import FakeHostJoin
from .drivers.host_join.none import NoneHostJoin
from .drivers.host_join.tailscale import TailscaleHostJoin
from .services.env import (
    BROKER_TOKEN,
    BROKER_URL,
    HOST_ID,
    JOIN_KEY,
    JOIN_SERVER,
    UNTRUSTED_ALLOWLIST,
    HostEnv,
    apply_env_policy,
)
from .services.fleet import Fleet, ShapeQuote
from .services.manager import GpuFleetManager, HostJoinManager
from .services.reap import other_machines

__all__ = [
    "BROKER_TOKEN",
    "BROKER_URL",
    "GPU_PROVIDER_SPEC_VERSION",
    "HOST_ID",
    "HOST_JOIN_SPEC_VERSION",
    "JOIN_FAILED",
    "JOIN_KEY",
    "JOIN_SERVER",
    "LOGS",
    "PULL_CREDENTIAL",
    "REGISTRY_AUTH",
    "SELF_DESTROY",
    "SERVERLESS",
    "UNTRUSTED_ALLOWLIST",
    "CredentialedProvider",
    "EnvPolicy",
    "FakeGpuProvider",
    "FakeHostJoin",
    "Fleet",
    "GpuFleetManager",
    "GpuProvider",
    "HostEnv",
    "HostJoin",
    "HostJoinManager",
    "HostKeys",
    "JoinKey",
    "LocalDockerGpuProvider",
    "LocalHost",
    "Machine",
    "MachineState",
    "NoneHostJoin",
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
    "TailscaleHostJoin",
    "VastGpuProvider",
    "apply_env_policy",
    "other_machines",
    "price_minor",
    "under_cap",
]
